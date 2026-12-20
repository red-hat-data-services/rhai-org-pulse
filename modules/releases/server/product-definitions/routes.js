'use strict'

const rateLimit = require('express-rate-limit')
const { blockDuringImpersonation } = require('../../../../shared/server/auth')
const {
  createSnapshot,
  publicSnapshot,
  applyProposal,
  createUnifiedDiff,
  proposalWarnings
} = require('./image-cc-service')
const gitlab = require('./gitlab-client')

function errorResponse(res, error) {
  const status = Number(error && error.status) || 500
  const safeStatus = status >= 400 && status < 600 ? status : 500
  const message = safeStatus === 500 ? 'Unable to process the Product Definitions request.' : error.message
  if (safeStatus >= 500) console.error('[image-cc] request failed:', error.message)
  res.status(safeStatus).json({ error: message, code: error.code || 'image_cc_error' })
}

function requireLiveMode(req, res, next) {
  if (process.env.DEMO_MODE === 'true') {
    return res.status(403).json({ error: 'Merge request creation is disabled in demo mode.', code: 'demo_mode' })
  }
  next()
}

function tokenFromBody(body) {
  const token = body && body.token
  if (typeof token !== 'string' || !token.trim() || token.length > 512) {
    const error = new Error('A GitLab personal access token with api scope is required.')
    error.status = 400
    error.code = 'token_required'
    throw error
  }
  return token.trim()
}

async function loadAtCurrentMaster(token, expectedSha) {
  const currentSha = await gitlab.getMasterSha(token)
  assertBaseSha(currentSha, expectedSha)
  const files = await gitlab.fetchSourceFiles(currentSha, token)
  const snapshot = createSnapshot(files, currentSha)
  return { currentSha, files, snapshot }
}

function assertBaseSha(currentSha, expectedSha) {
  if (expectedSha && expectedSha !== currentSha) {
    const error = new Error('Product Definitions changed after this report was loaded. Sync and preview the edit again.')
    error.status = 409
    error.code = 'stale_base'
    throw error
  }
}

function buildPreviewPayload(access, change, baseSha) {
  return {
    identity: access.user,
    access: {
      level: access.accessLevel,
      canWriteUpstream: access.canWriteUpstream,
      strategy: access.canWriteUpstream ? 'upstream branch' : 'personal fork'
    },
    baseSha,
    sourceFile: change.sourceFile,
    diff: createUnifiedDiff(change.sourceFile, change.originalContent, change.content),
    scope: change.proposal.scope,
    mode: change.proposal.mode,
    before: change.before,
    after: change.after,
    affectedImages: change.affectedImages,
    aliasReferences: change.aliasReferences,
    warnings: proposalWarnings(change)
  }
}

function mergeRequestText(change, requestEmail) {
  const target = change.proposal.scope === 'alias'
    ? change.proposal.alias
    : `${change.proposal.module}${change.proposal.image ? ` / ${change.proposal.image}` : ''}`
  const title = `Update ${change.proposal.mode === 'embargoed' ? 'embargoed' : 'non-embargoed'} CC list for ${target}`
  const imageLines = change.affectedImages.length
    ? change.affectedImages.map(image => `- \`${image}\``).join('\n')
    : '- Alias edit; see references below.'
  const referenceLines = change.aliasReferences.length
    ? change.aliasReferences.map(ref => ref.module
      ? `- ${ref.module}: ${ref.image ? `\`${ref.image}\`` : ref.field} (${ref.mode})`
      : `- ${ref.file}:${ref.line || '?'} (${ref.pointer})`).join('\n')
    : '- None'
  const description = [
    '## Org Pulse Image-to-CC update',
    '',
    `- **Scope:** ${change.proposal.scope}`,
    `- **Mode:** ${change.proposal.mode}`,
    `- **Module:** ${change.proposal.module || 'Alias shared across modules'}`,
    `- **Requested by:** ${requestEmail || 'authenticated Org Pulse user'}`,
    `- **Before:** ${change.before.length ? change.before.map(value => `\`${value}\``).join(', ') : '_empty_'}`,
    `- **After:** ${change.after.length ? change.after.map(value => `\`${value}\``).join(', ') : '_empty_'}`,
    '',
    '### Affected images',
    imageLines,
    '',
    '### Alias references',
    referenceLines,
    '',
    '> This merge request was created from Org Pulse. Org Pulse did not run `pd-mr-check.py`; Product Definitions CI remains authoritative. Org Pulse never approves or merges this change.'
  ].join('\n')
  return { title, description }
}

function registerProductDefinitionsRoutes(router, context) {
  const { requireAuth, requireScope, secrets } = context
  const readToken = secrets && (secrets.GITLAB_CEE_TOKEN || secrets.GITLAB_TOKEN)
  const createLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many merge request attempts. Try again later.', code: 'rate_limited' }
  })

  /**
   * @openapi
   * /api/modules/releases/product-definitions/image-cc:
   *   get:
   *     tags: [Releases - Product Definitions]
   *     summary: Get effective image-to-CC mappings from Product Definitions master
   *     responses:
   *       200:
   *         description: Effective embargoed and non-embargoed CC mappings with immutable source links
   *       502:
   *         description: Product Definitions could not be read atomically
   */
  router.get('/image-cc', requireAuth, requireScope('releases:read'), async function(req, res) {
    res.set('Cache-Control', 'no-store')
    try {
      const { commitSha, files } = await gitlab.fetchCurrentSources(readToken)
      res.json({
        ...publicSnapshot(createSnapshot(files, commitSha)),
        capabilities: {
          demoMode: process.env.DEMO_MODE === 'true',
          canCreateMergeRequest: process.env.DEMO_MODE !== 'true'
        }
      })
    } catch (error) {
      errorResponse(res, error)
    }
  })

  /**
   * @openapi
   * /api/modules/releases/product-definitions/image-cc/preview:
   *   post:
   *     tags: [Releases - Product Definitions]
   *     summary: Preview a Product Definitions CC-list merge request
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [token, baseSha, proposal]
   *     responses:
   *       200:
   *         description: Exact diff, GitLab identity and affected images
   *       409:
   *         description: Product Definitions master changed after the report loaded
   */
  router.post('/image-cc/preview', requireAuth, blockDuringImpersonation, requireLiveMode, requireScope('releases:read'), async function(req, res) {
    res.set('Cache-Control', 'no-store')
    try {
      const token = tokenFromBody(req.body)
      const baseSha = String(req.body.baseSha || '')
      const [loaded, access] = await Promise.all([
        loadAtCurrentMaster(token, baseSha),
        gitlab.inspectIdentityAndAccess(token)
      ])
      const change = applyProposal(loaded.snapshot, loaded.files, req.body.proposal)
      res.json(buildPreviewPayload(access, change, loaded.currentSha))
    } catch (error) {
      errorResponse(res, error)
    }
  })

  /**
   * @openapi
   * /api/modules/releases/product-definitions/image-cc/merge-requests:
   *   post:
   *     tags: [Releases - Product Definitions]
   *     summary: Create a Product Definitions merge request from an upstream branch or personal fork
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [token, baseSha, clientRequestId, proposal]
   *     responses:
   *       201:
   *         description: Merge request created or an idempotent existing request reused
   *       409:
   *         description: Product Definitions master or deterministic branch conflicts
   */
  router.post(
    '/image-cc/merge-requests',
    createLimiter,
    requireAuth,
    blockDuringImpersonation,
    requireLiveMode,
    requireScope('releases:read'),
    async function(req, res) {
      res.set('Cache-Control', 'no-store')
      try {
        const token = tokenFromBody(req.body)
        const baseSha = String(req.body.baseSha || '')
        const loaded = await loadAtCurrentMaster(token, baseSha)
        const change = applyProposal(loaded.snapshot, loaded.files, req.body.proposal)
        const text = mergeRequestText(change, req.userEmail)
        const result = await gitlab.submitMergeRequest({
          token,
          baseSha: loaded.currentSha,
          clientRequestId: req.body.clientRequestId,
          file: change.sourceFile,
          content: change.content,
          commitMessage: text.title,
          title: text.title,
          description: text.description
        })
        res.status(result.reused ? 200 : 201).json(result)
      } catch (error) {
        errorResponse(res, error)
      }
    }
  )
}

module.exports = registerProductDefinitionsRoutes
module.exports.loadAtCurrentMaster = loadAtCurrentMaster
module.exports.buildPreviewPayload = buildPreviewPayload
module.exports.mergeRequestText = mergeRequestText
module.exports.requireLiveMode = requireLiveMode
module.exports.assertBaseSha = assertBaseSha

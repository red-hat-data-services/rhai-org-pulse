'use strict'

const {
  GITLAB_ORIGIN,
  PROJECT_PATH,
  MASTER_BRANCH,
  SOURCE_FILES
} = require('./image-cc-service')

const API_ROOT = `${GITLAB_ORIGIN}/api/v4`
const PROJECT_ID = encodeURIComponent(PROJECT_PATH)
let requestFetch = global.fetch

class GitLabError extends Error {
  constructor(message, status = 502, code = 'gitlab_error') {
    super(message)
    this.name = 'GitLabError'
    this.status = status
    this.code = code
  }
}

function headers(token, json = false) {
  const result = { Accept: 'application/json' }
  if (token) result['PRIVATE-TOKEN'] = token
  if (json) result['Content-Type'] = 'application/json'
  return result
}

async function apiRequest(path, options = {}) {
  let response
  try {
    response = await requestFetch(`${API_ROOT}${path}`, {
      method: options.method || 'GET',
      headers: headers(options.token, options.body !== undefined),
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeout || 30000)
    })
  } catch {
    throw new GitLabError('Unable to reach Product Definitions in GitLab.', 502, 'gitlab_unavailable')
  }

  if (!response.ok) {
    if (response.status === 400) throw new GitLabError('GitLab rejected the request.', 400, 'bad_request')
    if (response.status === 401) throw new GitLabError('GitLab rejected the personal access token.', 401, 'invalid_token')
    if (response.status === 403) throw new GitLabError('The GitLab token does not have permission for this action.', 403, 'forbidden')
    if (response.status === 404) throw new GitLabError('The requested GitLab project or resource was not found.', 404, 'not_found')
    if (response.status === 409) throw new GitLabError('GitLab reported a conflicting change.', 409, 'conflict')
    if (response.status === 429) throw new GitLabError('GitLab rate limit reached. Try again later.', 429, 'rate_limited')
    throw new GitLabError(`GitLab API request failed (${response.status}).`, 502)
  }

  if (options.raw) return response.text()
  if (response.status === 204) return null
  return response.json()
}

async function optionalApiRequest(path, options = {}) {
  try {
    return await apiRequest(path, options)
  } catch (error) {
    if (error instanceof GitLabError && error.status === 404) return null
    throw error
  }
}

async function getMasterSha(token) {
  const branch = await apiRequest(`/projects/${PROJECT_ID}/repository/branches/${encodeURIComponent(MASTER_BRANCH)}`, { token })
  const sha = branch && branch.commit && branch.commit.id
  if (!sha) throw new GitLabError('GitLab did not return the master commit SHA.')
  return sha
}

async function getRawFile(file, ref, token, projectId = PROJECT_PATH) {
  return apiRequest(
    `/projects/${encodeURIComponent(String(projectId))}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(ref)}`,
    { token, raw: true }
  )
}

async function fetchSourceFiles(commitSha, token) {
  const entries = await Promise.all(SOURCE_FILES.map(async file => [file, await getRawFile(file, commitSha, token)]))
  return Object.fromEntries(entries)
}

async function fetchCurrentSources(token) {
  const commitSha = await getMasterSha(token)
  const files = await fetchSourceFiles(commitSha, token)
  return { commitSha, files }
}

async function authenticate(token) {
  if (!token || typeof token !== 'string' || token.length > 512) {
    throw new GitLabError('A GitLab personal access token is required.', 400, 'token_required')
  }
  return apiRequest('/user', { token })
}

function accessLevel(project) {
  const permissions = project && project.permissions
  return Math.max(
    Number(permissions && permissions.project_access && permissions.project_access.access_level) || 0,
    Number(permissions && permissions.group_access && permissions.group_access.access_level) || 0
  )
}

async function getUpstreamProject(token) {
  return apiRequest(`/projects/${PROJECT_ID}`, { token })
}

async function inspectIdentityAndAccess(token) {
  const [user, project] = await Promise.all([authenticate(token), getUpstreamProject(token)])
  return {
    user: { id: user.id, username: user.username, name: user.name },
    project: { id: project.id, pathWithNamespace: project.path_with_namespace, webUrl: project.web_url },
    accessLevel: accessLevel(project),
    canWriteUpstream: accessLevel(project) >= 30
  }
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function findOrCreateFork(token, upstream, user, options = {}) {
  const forkPath = `${user.username}/${upstream.path || 'product-definitions'}`
  let fork = await optionalApiRequest(`/projects/${encodeURIComponent(forkPath)}`, { token })
  if (fork && (!fork.forked_from_project || fork.forked_from_project.id !== upstream.id)) {
    throw new GitLabError(`The project ${forkPath} already exists but is not a fork of ${upstream.path_with_namespace}.`, 409, 'fork_path_conflict')
  }
  if (!fork) {
    fork = await apiRequest(`/projects/${encodeURIComponent(String(upstream.id))}/fork`, {
      method: 'POST',
      token,
      body: { namespace: user.username, path: upstream.path || 'product-definitions' },
      timeout: 60000
    })
  }

  const maxAttempts = options.maxAttempts || 40
  const intervalMs = options.intervalMs === undefined ? 750 : options.intervalMs
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const current = await apiRequest(`/projects/${encodeURIComponent(String(fork.id))}`, { token })
    if (!current.import_status || ['finished', 'none'].includes(current.import_status)) return current
    if (current.import_status === 'failed') throw new GitLabError('GitLab could not create the personal fork.', 502, 'fork_failed')
    if (intervalMs) await wait(intervalMs)
  }
  throw new GitLabError('Timed out waiting for the personal fork to become ready.', 504, 'fork_timeout')
}

async function existingMergeRequest(token, sourceProjectId, branch, upstreamId) {
  const query = new URLSearchParams({ state: 'opened', source_branch: branch, per_page: '20' })
  const requests = await apiRequest(`/projects/${encodeURIComponent(String(sourceProjectId))}/merge_requests?${query}`, { token })
  return (requests || []).find(request => !upstreamId || request.target_project_id === upstreamId) || null
}

async function ensureBranchCommit({ token, projectId, branch, baseSha, file, content, message }) {
  try {
    const commit = await apiRequest(`/projects/${encodeURIComponent(String(projectId))}/repository/commits`, {
      method: 'POST',
      token,
      body: {
        branch,
        start_sha: baseSha,
        commit_message: message,
        actions: [{ action: 'update', file_path: file, content }]
      },
      timeout: 60000
    })
    return { commit, reused: false }
  } catch (error) {
    if (!(error instanceof GitLabError) || ![400, 409].includes(error.status)) throw error
    const existing = await optionalApiRequest(
      `/projects/${encodeURIComponent(String(projectId))}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(branch)}`,
      { token, raw: true }
    )
    if (existing === content) return { commit: null, reused: true }
    throw new GitLabError('The deterministic branch already exists with different content.', 409, 'branch_conflict')
  }
}

async function createMergeRequest({ token, sourceProject, upstreamProject, branch, title, description }) {
  const existing = await existingMergeRequest(token, sourceProject.id, branch, upstreamProject.id)
  if (existing) return { mergeRequest: existing, reused: true }

  const body = {
    source_branch: branch,
    target_branch: MASTER_BRANCH,
    title,
    description,
    remove_source_branch: true
  }
  if (sourceProject.id !== upstreamProject.id) body.target_project_id = upstreamProject.id

  const mergeRequest = await apiRequest(`/projects/${encodeURIComponent(String(sourceProject.id))}/merge_requests`, {
    method: 'POST',
    token,
    body,
    timeout: 60000
  })
  return { mergeRequest, reused: false }
}

function deterministicBranch(clientRequestId) {
  const safe = String(clientRequestId || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 64)
  if (!safe || safe.length < 8) throw new GitLabError('A valid client request ID is required.', 400, 'invalid_request_id')
  return `org-pulse/image-cc-${safe}`
}

async function submitMergeRequest(options) {
  const access = await inspectIdentityAndAccess(options.token)
  const upstream = await getUpstreamProject(options.token)
  const sourceProject = access.canWriteUpstream
    ? upstream
    : await findOrCreateFork(options.token, upstream, access.user, options.forkOptions)
  const branch = deterministicBranch(options.clientRequestId)

  await ensureBranchCommit({
    token: options.token,
    projectId: sourceProject.id,
    branch,
    baseSha: options.baseSha,
    file: options.file,
    content: options.content,
    message: options.commitMessage
  })
  const result = await createMergeRequest({
    token: options.token,
    sourceProject,
    upstreamProject: upstream,
    branch,
    title: options.title,
    description: options.description
  })

  return {
    url: result.mergeRequest.web_url,
    iid: result.mergeRequest.iid,
    branch,
    forked: sourceProject.id !== upstream.id,
    reused: result.reused,
    sourceProject: sourceProject.path_with_namespace
  }
}

function _setFetch(fetchImpl) {
  requestFetch = fetchImpl || global.fetch
}

module.exports = {
  GitLabError,
  apiRequest,
  getMasterSha,
  getRawFile,
  fetchSourceFiles,
  fetchCurrentSources,
  authenticate,
  accessLevel,
  inspectIdentityAndAccess,
  findOrCreateFork,
  existingMergeRequest,
  ensureBranchCommit,
  createMergeRequest,
  deterministicBranch,
  submitMergeRequest,
  _setFetch
}

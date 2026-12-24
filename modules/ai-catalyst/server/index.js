const { createFeedClient, validateFeedDestination, redactUrl, redactText } = require('./feed-client');
const {
  getShowcaseData,
  fetchShowcaseData,
  getCachedShowcaseData,
  STORAGE_KEY: SHOWCASE_STORAGE_KEY,
  getReferencedPillarKeys,
  mergePillarMetadata,
  normalizeShowcaseData,
  parseArrayField,
  isDraftEntry,
} = require('./showcase/feed-sync');
const { getConfig: getShowcaseConfig, saveConfig: saveShowcaseConfig } = require('./showcase/config');
const { getConfig: getBoardConfig, saveConfig: saveBoardConfig } = require('./board-config');

const DEMO_MODE = process.env.DEMO_MODE === 'true';
const BOARD_MONTH_PATTERN = '\\d{4}-(0[1-9]|1[0-2])';
const BOARD_MONTH_RE = new RegExp(`^${BOARD_MONTH_PATTERN}$`);
const BOARD_NAME_RE = new RegExp(`^board-${BOARD_MONTH_PATTERN}$`);

function availableBoards(index) {
  return (index?.boards || []).filter(board => typeof board?.month === 'string' && BOARD_MONTH_RE.test(board.month));
}
const STORAGE_PREFIX = 'ai-catalyst';
const INDEX_PATH = `${STORAGE_PREFIX}/index.json`;
const DEFAULT_FEED_URL = 'https://pocexplorer.redhataicatalyst.com';
const DEFAULT_SHOWCASE_FEED_URL = 'https://showcase.redhataicatalyst.com';

const LIST_FIELDS = new Set([
  'capability_labels', 'red_hat_stack', 'sources'
]);

const NUMERIC_FIELDS = new Set([
  'impact_score', 'feasibility_score', 'board_feasibility_score',
  'audience_value', 'strategic_alignment', 'strategy_fit',
  'platform_leverage', 'demo_potential',
  'container_readiness', 'dependency_profile',
  'reproduction_confidence', 'complexity_sweet_spot',
  'stars', 'stars_velocity', 'contributors', 'open_issues',
  'vram_gb', 'sort_order'
]);

const BOOLEAN_FIELDS = new Set([
  'board_feasibility_estimated', 'board_passes_gate',
  'gpu_required', 'has_dockerfile'
]);

const JSON_FIELDS = new Set(['pm_review_history']);

function snakeToCamel(str) {
  return str.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

/**
 * Map one feed row (object keyed by snake_case column) to the camelCase
 * candidate contract. Board feed rows stringify every value to former-sheet
 * semantics: "yes"/"no" booleans, decimal-string numbers, ", "-joined lists.
 */
function parseFeedRow(row, rowNumber) {
  const obj = { feasible: null, feasibilityReason: '' };
  for (const [key, raw] of Object.entries(row || {})) {
    if (!key) continue;
    const camel = snakeToCamel(key);
    const val = typeof raw === 'string' ? raw.trim() : raw;

    if (key === 'feasible') {
      if (val === '' || val === null || val === undefined) {
        obj.feasible = null;
      } else if (val === 'yes') {
        obj.feasible = true;
      } else if (val === 'no') {
        obj.feasible = false;
      } else {
        throw new Error(`malformed feasible on feed row ${rowNumber} ("${row.title || row.unique_id || 'unknown'}") — expected "yes", "no", or blank`);
      }
    } else if (key === 'feasibility_reason') {
      obj.feasibilityReason = typeof val === 'string' ? val : '';
    } else if (LIST_FIELDS.has(key)) {
      obj[camel] = parseArrayField(raw);
    } else if (NUMERIC_FIELDS.has(key)) {
      const n = Number(val);
      obj[camel] = (val === '' || val === null || val === undefined) ? null : (Number.isFinite(n) ? n : null);
    } else if (BOOLEAN_FIELDS.has(key)) {
      // Tri-state: the feed says "unknown" or leaves the cell blank for
      // trend rows. Collapsing that to "No" asserts something the feed never
      // said (GPU Required: No on 443 of 678 real rows).
      const s = typeof val === 'string' ? val.toLowerCase() : '';
      if (s === 'yes' || s === 'true' || s === '1') obj[camel] = true;
      else if (s === 'no' || s === 'false' || s === '0') obj[camel] = false;
      else obj[camel] = null;
    } else if (JSON_FIELDS.has(key)) {
      // Empty means "no review history yet"; anything else must parse to an
      // array or the board fails loudly instead of silently erasing history.
      if (val === '' || val === null || val === undefined) {
        obj[camel] = [];
      } else {
        let parsed;
        try {
          parsed = JSON.parse(val);
        } catch {
          parsed = undefined;
        }
        if (!Array.isArray(parsed)) {
          throw new Error(`malformed ${key} on feed row "${row.title || row.unique_id || 'unknown'}" — expected a JSON array`);
        }
        // Elements reach CandidateDetail.vue, which reads review.timestamp
        // and lowercases review.decision: a null element or non-string
        // decision must fail the board here, not crash the client later.
        const badElement = parsed.find(e =>
          !(e && typeof e === 'object' && !Array.isArray(e)) ||
          (e.decision !== undefined && typeof e.decision !== 'string'));
        if (badElement !== undefined) {
          throw new Error(`malformed ${key} on feed row "${row.title || row.unique_id || 'unknown'}" — every element must be an object with a string decision`);
        }
        obj[camel] = parsed;
      }
    } else {
      obj[camel] = val;
    }
  }
  return obj;
}

function parseBoardRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    // Padding rows are empty after trimming — the parser trims every cell,
    // so an untrimmed emptiness test would keep whitespace-only rows and
    // store garbage candidates over valid cached data.
    .flatMap((row, index) => row && Object.values(row).some(v => v != null && String(v).trim() !== '')
      ? [parseFeedRow(row, index + 1)]
      : []);
}

function extractDecisionStatus(candidate) {
  const dec = (candidate.pmDecision || '').toLowerCase();
  if (!dec) return 'pending';
  // Negatives first: "Disapprove" and "Not approved" contain "approve".
  if (/disapprov|declin|reject|\bnot\s+approv/.test(dec)) return 'declined';
  if (dec.includes('revisit')) return 'revisit';
  if (/\bapprov/.test(dec)) return 'approved';
  return 'pending';
}

function normalizeCachedFeasible(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === 'yes') return true;
    if (trimmed === 'no') return false;
  }
  return null;
}

function withFeasibilityDefaults(candidate) {
  return {
    ...candidate,
    feasible: normalizeCachedFeasible(candidate.feasible),
    feasibilityReason: typeof candidate.feasibilityReason === 'string' ? candidate.feasibilityReason.trim() : '',
  };
}

/** Apply the board's category/source/status filters and its sort order. */
function filterCandidates(candidates, query) {
  let filtered = candidates;

  if (query.category) {
    filtered = filtered.filter(c => c.category === query.category);
  }
  if (query.source) {
    // The feed uses "hackernews"; the filter option keeps the legacy "hn".
    const sources = query.source === 'hn' || query.source === 'hackernews'
      ? ['hn', 'hackernews']
      : [query.source];
    filtered = filtered.filter(c => sources.includes(c.source));
  }
  if (query.status) {
    filtered = filtered.filter(c => extractDecisionStatus(c) === query.status);
  }

  const sort = query.sort || 'impact';
  const sortFns = {
    impact: (a, b) => (b.impactScore || 0) - (a.impactScore || 0),
    feasibility: (a, b) => (b.boardFeasibilityScore || b.feasibilityScore || 0) - (a.boardFeasibilityScore || a.feasibilityScore || 0),
    stars: (a, b) => (b.stars || 0) - (a.stars || 0),
    newest: (a, b) => (b.firstSeen || '').localeCompare(a.firstSeen || '')
  };
  if (sortFns[sort]) {
    filtered = [...filtered].sort(sortFns[sort]);
  }

  return filtered;
}

function computeStats(candidates) {
  const byCategory = {};
  const byStatus = {};
  let totalImpact = 0;
  let totalFeasibility = 0;
  let impactCount = 0;
  let feasibilityCount = 0;

  for (const c of candidates) {
    const cat = c.category || 'unknown';
    byCategory[cat] = (byCategory[cat] || 0) + 1;

    const status = extractDecisionStatus(c);
    byStatus[status] = (byStatus[status] || 0) + 1;

    if (c.impactScore != null) { totalImpact += c.impactScore; impactCount++; }
    const fScore = c.boardFeasibilityScore ?? c.feasibilityScore;
    if (fScore != null) { totalFeasibility += fScore; feasibilityCount++; }
  }

  return {
    total: candidates.length,
    byCategory,
    byStatus,
    avgImpactScore: impactCount ? Math.round(totalImpact / impactCount * 100) / 100 : null,
    avgFeasibilityScore: feasibilityCount ? Math.round(totalFeasibility / feasibilityCount * 100) / 100 : null
  };
}

/**
 * @param {import('express').Router} router
 * @param {import('../../../shared/server/module-context').ModuleContext} context
 */
module.exports = function registerRoutes(router, context) {
  const { storage, requireAuth, requireAdmin, requireScope, secrets } = context;
  const { readFromStorage, writeToStorage } = storage;

  context.registerScopes([
    { key: 'ai-catalyst:read', label: 'AI Catalyst (Read)', description: 'Read AI Catalyst board data', category: 'AI Catalyst' },
    { key: 'ai-catalyst:showcase', label: 'AI Catalyst Showcase (Read)', description: 'Read AI Catalyst showcase data', category: 'AI Catalyst' }
  ]);

  let lastSyncTime = null;
  let lastSyncAttemptTime = null;
  let lastSyncError = null;
  let syncRunning = false;

  // Loopback feed URLs are opt-in: without this flag the token never goes to
  // a local listener, so stored settings cannot exfiltrate it on-loopback.
  // Declared in module.json (non-secret flag); resolveSecret is the
  // sanctioned env accessor — module server code never reads secrets
  // from process.env.
  const allowLoopback = context.resolveSecret('POC_EXPLORER_ALLOW_LOOPBACK') === '1';

  /** Resolve the feed token, trimming whitespace from file-mounted secrets. */
  function getFeedToken() {
    // Secrets created from files often carry a trailing newline; a bare
    // whitespace value must not count as configured and send a broken header.
    return String((secrets && secrets.POC_EXPLORER_FEED_TOKEN) || context.resolveSecret('POC_EXPLORER_FEED_TOKEN') || '').trim();
  }

  async function getBoardFeedUrl() {
    const configured = (await getBoardConfig(readFromStorage)).feedUrl;
    return configured || (secrets && secrets.POC_EXPLORER_FEED_URL) || DEFAULT_FEED_URL;
  }

  async function getShowcaseFeedUrl() {
    const configured = (await getShowcaseConfig(readFromStorage)).feedUrl;
    return configured || (secrets && secrets.POC_EXPLORER_SHOWCASE_FEED_URL) || DEFAULT_SHOWCASE_FEED_URL;
  }

  // Origins the feed token may be sent to: the two documented defaults plus
  // env-configured URLs (machine-level operator approval). Loopback is only
  // reachable at all when POC_EXPLORER_ALLOW_LOOPBACK=1 is set.
  function getAllowedFeedOrigins() {
    const origins = new Set();
    for (const url of [
      DEFAULT_FEED_URL,
      DEFAULT_SHOWCASE_FEED_URL,
      secrets && secrets.POC_EXPLORER_FEED_URL,
      secrets && secrets.POC_EXPLORER_SHOWCASE_FEED_URL,
    ]) {
      if (!url) continue;
      try {
        origins.add(new URL(url).origin);
      } catch {
        // Malformed env URLs fall through to the feed client's own validation.
      }
    }
    return [...origins];
  }

  async function isConfigured() {
    return !!getFeedToken();
  }

  async function readIndex() {
    return (await readFromStorage(INDEX_PATH)) || { boards: [] };
  }

  async function readBoard(month) {
    return await readFromStorage(`${STORAGE_PREFIX}/boards/${month}.json`);
  }

  // --- Demo data ---

  function getDemoIndex() {
    try {
      return require('../../../fixtures/ai-catalyst/index.json');
    } catch {
      return { boards: [] };
    }
  }

  function getDemoBoard(month) {
    try {
      return require(`../../../fixtures/ai-catalyst/boards/${month}.json`);
    } catch {
      return null;
    }
  }

  /**
   * Resolve the pillar metadata represented by a complete monthly board.
   *
   * Board filters only change the candidate list returned to the client; the
   * pillar catalog must continue to describe the full unfiltered board. Do
   * not include showcase entry references here because those entries are a
   * separate catalog and may contain pillars with no board candidates.
   */
  function getBoardPillars(candidates, showcaseData) {
    const referencedKeys = getReferencedPillarKeys([], candidates);
    const referencedSet = new Set(referencedKeys);
    const metadata = (showcaseData && Array.isArray(showcaseData.pillars))
      ? showcaseData.pillars.filter(pillar => pillar && referencedSet.has(pillar.pillarKey))
      : [];

    return mergePillarMetadata(
      metadata,
      referencedKeys,
    );
  }

  /**
   * Resolve the complete showcase pillar catalog, including configured
   * pillars that currently have no entries. Entry references are synthesized
   * when a feed refresh has entries ahead of its pillar metadata row.
   */
  function getShowcasePillars(entries, showcaseData) {
    return mergePillarMetadata(
      showcaseData && showcaseData.pillars,
      getReferencedPillarKeys(entries, []),
    );
  }

  // --- Sync logic ---

  /** Persist the attempt time and error without touching cached boards. */
  async function persistSyncAttempt(error) {
    try {
      const existingIndex = await readIndex();
      await writeToStorage(INDEX_PATH, {
        ...(existingIndex || {}),
        boards: (existingIndex && existingIndex.boards) || [],
        lastSynced: (existingIndex && existingIndex.lastSynced) || null,
        lastAttemptedAt: lastSyncAttemptTime,
        lastError: error
      });
    } catch (persistErr) {
      console.error('[ai-catalyst] Failed to persist sync status:', persistErr.message);
    }
  }

  /** Fetch every listed board, persist it, and report per-board failures. */
  async function syncBoards() {
    if (syncRunning) return { status: 'skipped', reason: 'sync already running' };
    if (!(await isConfigured())) return { status: 'skipped', reason: 'not configured' };
    // Only real runs count as an attempt; a skip is not a failure.
    lastSyncAttemptTime = new Date().toISOString();
    syncRunning = true;
    try {
      const client = createFeedClient({
        baseUrl: await getBoardFeedUrl(),
        token: getFeedToken(),
        allowedOrigins: getAllowedFeedOrigins(),
        allowLoopback,
      });

      const listedBoards = await client.listBoards();

      if (listedBoards.length === 0) {
        // A shape-valid empty list is a degraded feed, not a successful
        // sync: the skip shape keeps the refresh handler due for the next
        // tick instead of stamping success for a full cadence window.
        lastSyncError = 'feed returned no boards';
        await persistSyncAttempt(lastSyncError);
        return { status: 'skipped', reason: 'feed returned no boards' };
      }

      // A name the board filter drops is failed propagation, not a silent
      // skip: it rides failed[] so the refresh handler rejects the run.
      const failed = listedBoards
        .filter(n => !BOARD_NAME_RE.test(n))
        .map(n => ({ board: n, error: 'board name does not match board-YYYY-MM' }));
      const boardNames = listedBoards.filter(n => BOARD_NAME_RE.test(n));

      const existingIndex = await readIndex();
      const previousByMonth = new Map((existingIndex.boards || []).map(b => [b.month, b]));
      const months = new Set(previousByMonth.keys());
      const syncedMonths = new Set();
      let syncCount = 0;

      for (const boardName of boardNames) {
        const month = boardName.replace('board-', '');
        try {
          const payload = await client.getBoard(boardName);
          const candidates = parseBoardRows(payload.rows);
          if (candidates.some(candidate => !candidate.uniqueId && !candidate.link)) {
            throw new Error('invalid candidate identity — expected a unique_id or source link');
          }
          if (candidates.length === 0 && payload.count > 0) {
            throw new Error(`degraded board payload — reported ${payload.count} rows but none parsed into candidates`);
          }
          await writeToStorage(`${STORAGE_PREFIX}/boards/${month}.json`, candidates);
          syncCount++;
          syncedMonths.add(month);
          months.add(month);
        } catch (err) {
          failed.push({ board: boardName, error: err.message || String(err) });
        }
      }

      const now = new Date().toISOString();
      const boards = [];
      for (const month of [...months].sort().reverse()) {
        const data = await readBoard(month);
        boards.push({
          month,
          candidateCount: Array.isArray(data) ? data.length : 0,
          // Months that did not sync this run keep their previous timestamp,
          // so a failed refresh cannot masquerade as a fresh sync.
          lastSynced: syncedMonths.has(month) ? now : (previousByMonth.get(month) || {}).lastSynced || null
        });
      }

      // Advance the run stamp when at least one month was written: a single
      // broken board must not pin /config.lastSyncTime forever. Months that
      // did not sync keep their previous stamp.
      const advanced = syncCount > 0;
      const lastError = failed.length
        ? redactText(`Board sync failed for ${failed.length}/${listedBoards.length} boards — ${failed.map(f => `${f.board}: ${f.error}`).join('; ')}`)
        : null;
      await writeToStorage(INDEX_PATH, {
        boards,
        lastSynced: advanced ? now : (existingIndex.lastSynced || null),
        // Persist the attempt and error so a restart cannot erase the signal.
        lastAttemptedAt: now,
        lastError
      });
      if (advanced) {
        lastSyncTime = now;
      }
      lastSyncError = lastError;
      return { synced: syncCount, failed, total: listedBoards.length };
    } catch (err) {
      // A failure before the per-board loop (unreachable proxy, 401, bad
      // shape) must also survive a restart, not just live in memory.
      lastSyncError = redactText(err.message || String(err));
      await persistSyncAttempt(lastSyncError);
      throw err;
    } finally {
      syncRunning = false;
    }
  }

  // --- API Routes ---

  /**
   * @openapi
   * /api/modules/ai-catalyst/board-config:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get board configuration (admin)
   *     responses:
   *       200:
   *         description: Current board configuration
   */
  router.get('/board-config', requireAdmin, async function(req, res) {
    try {
      res.json(await getBoardConfig(readFromStorage));
    } catch (err) {
      // Let the admin see and replace an unreadable stored value instead of
      // the panel hiding the field.
      res.json({ feedUrl: '', configReadError: err.message });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/board-config:
   *   post:
   *     tags: [AI Catalyst]
   *     summary: Update board configuration (admin)
   *     responses:
   *       200:
   *         description: Configuration saved
   *       400:
   *         description: Validation error
   */
  router.post('/board-config', requireAdmin, async function(req, res) {
    try {
      const feedUrl = req.body && req.body.feedUrl;
      // Fail at save time, not silently on every sync: the client refuses an
      // unapproved or HTTPS-less URL before any request is made.
      if (typeof feedUrl === 'string' && feedUrl.trim()) {
        validateFeedDestination(feedUrl.trim(), getAllowedFeedOrigins(), allowLoopback);
      }
      await saveBoardConfig(writeToStorage, req.body || {});
      res.json({ status: 'saved' });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/config:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get module configuration and connection status
   *     responses:
   *       200:
   *         description: Configuration status
   */
  router.get('/config', requireAuth, requireScope('ai-catalyst:read'), async function(req, res) {
    const index = DEMO_MODE ? getDemoIndex() : await readIndex();
    let feedUrl = null;
    let configError = null;
    try {
      feedUrl = await getBoardFeedUrl();
    } catch (err) {
      configError = err.message || String(err);
    }
    const syncError = lastSyncError || (index && index.lastError) || null;
    res.json({
      configured: await isConfigured(),
      demoMode: DEMO_MODE,
      lastSyncTime: lastSyncTime || (index && index.lastSynced) || null,
      // The persisted attempt/error survive a restart; the module state is
      // fresher when a run happened in this process.
      lastSyncAttemptTime: lastSyncAttemptTime || (index && index.lastAttemptedAt) || null,
      lastSyncError: syncError ? redactText(syncError) : null,
      // The effective URL, not the stored override: a save that later fails
      // closed is visible without reading the pod logs.
      feedUrl: feedUrl ? redactUrl(feedUrl) : null,
      configError: configError ? redactText(configError) : null,
      boardCount: availableBoards(index).length
    });
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/boards:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: List available monthly boards
   *     responses:
   *       200:
   *         description: Array of available board months with candidate counts
   */
  router.get('/boards', requireAuth, requireScope('ai-catalyst:read'), async function(req, res) {
    const index = DEMO_MODE ? getDemoIndex() : await readIndex();
    res.json({ boards: availableBoards(index) });
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/boards/{month}:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get candidates for a specific monthly board
   *     parameters:
   *       - name: month
   *         in: path
   *         required: true
   *         schema:
   *           type: string
   *         description: Month in YYYY-MM format
   *       - name: category
   *         in: query
   *         schema:
   *           type: string
   *         description: Filter by strategy pillar category
   *       - name: status
   *         in: query
   *         schema:
   *           type: string
   *           enum: [pending, approved, declined, revisit]
   *         description: Filter by PM decision status
   *       - name: source
   *         in: query
   *         schema:
   *           type: string
   *           enum: [github, hn, hackernews, reddit]
   *         description: Filter by discovery source
   *       - name: sort
   *         in: query
   *         schema:
   *           type: string
   *           enum: [impact, feasibility, stars, newest]
   *         description: Sort order (default impact; feasibility kept for legacy API compatibility)
   *     responses:
   *       200:
   *         description: Filtered and sorted candidates (with feasible boolean/null and feasibilityReason string) plus pillar metadata referenced by the board
   *       400:
   *         description: Invalid month format
   *       404:
   *         description: Board not found
   */
  router.get('/boards/:month', requireAuth, requireScope('ai-catalyst:read'), async function(req, res) {
    const { month } = req.params;
    if (!BOARD_MONTH_RE.test(month)) {
      return res.status(400).json({ error: 'Month must be in YYYY-MM format' });
    }

    const candidates = DEMO_MODE ? getDemoBoard(month) : await readBoard(month);
    if (!candidates) {
      return res.status(404).json({ error: `Board not found for ${month}` });
    }

    const filtered = filterCandidates(candidates, req.query).map(withFeasibilityDefaults);
    const showcaseData = await loadPillarData();
    res.json({
      month,
      total: candidates.length,
      filtered: filtered.length,
      pillars: getBoardPillars(candidates, showcaseData),
      candidates: filtered
    });
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/candidates/{id}:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get a single candidate by unique ID
   *     parameters:
   *       - name: id
   *         in: path
   *         required: true
   *         schema:
   *           type: string
   *         description: Candidate unique_id, or source link for legacy rows without an ID
   *       - name: month
   *         in: query
   *         schema:
   *           type: string
   *         description: Optional board month (YYYY-MM) to scope lookup when a candidate appears on multiple boards
   *     responses:
   *       200:
   *         description: Candidate details (with feasible boolean/null and feasibilityReason string) and resolved strategy pillar metadata
   *       400:
   *         description: Invalid month format
   *       404:
   *         description: Candidate not found
   */
  router.get('/candidates/:id', requireAuth, requireScope('ai-catalyst:read'), async function(req, res) {
    const { id } = req.params;
    const hasMonthParam = !!(req.query && Object.hasOwn(req.query, 'month'));
    const requestedMonth = hasMonthParam ? req.query.month : undefined;
    if (hasMonthParam && (typeof requestedMonth !== 'string' || !BOARD_MONTH_RE.test(requestedMonth))) {
      return res.status(400).json({ error: 'Month must be in YYYY-MM format' });
    }
    const index = hasMonthParam ? null : (DEMO_MODE ? getDemoIndex() : await readIndex());
    const months = hasMonthParam
      ? [requestedMonth]
      : availableBoards(index).map(board => board.month);

    for (const month of months) {
      const candidates = DEMO_MODE ? getDemoBoard(month) : await readBoard(month);
      if (!Array.isArray(candidates)) continue;
      const found = candidates.find(c => c.uniqueId === id || (!c.uniqueId && c.link === id));
      if (found) {
        const showcaseData = await loadPillarData();
        const pillar = getBoardPillars([found], showcaseData)
          .find(p => p.pillarKey === found.category) || null;
        return res.json({ ...withFeasibilityDefaults(found), boardMonth: month, pillar });
      }
    }
    res.status(404).json({ error: `Candidate not found: ${id}` });
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/stats:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get aggregate statistics across all boards
   *     parameters:
   *       - name: month
   *         in: query
   *         schema:
   *           type: string
   *         description: Limit stats to a specific month (YYYY-MM)
   *     responses:
   *       200:
   *         description: Aggregate statistics
   *       400:
   *         description: Invalid month format
   */
  router.get('/stats', requireAuth, requireScope('ai-catalyst:read'), async function(req, res) {
    const { month } = req.query;
    if (month !== undefined && month !== '' && (typeof month !== 'string' || !BOARD_MONTH_RE.test(month))) {
      return res.status(400).json({ error: 'Month must be in YYYY-MM format' });
    }
    const index = DEMO_MODE ? getDemoIndex() : await readIndex();

    if (month) {
      const candidates = DEMO_MODE ? getDemoBoard(month) : await readBoard(month);
      return res.json(computeStats(candidates || []));
    }

    const allCandidates = [];
    const months = availableBoards(index).map(board => board.month);
    for (const m of months) {
      const candidates = DEMO_MODE ? getDemoBoard(m) : await readBoard(m);
      if (Array.isArray(candidates)) {
        allCandidates.push(...candidates);
      }
    }
    res.json(computeStats(allCandidates));
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/sync:
   *   post:
   *     tags: [AI Catalyst]
   *     summary: Manually trigger board sync from the POC Explorer feed (admin)
   *     responses:
   *       200:
   *         description: Sync result
   *       500:
   *         description: Sync failed
   */
  router.post('/sync', requireAdmin, async function(req, res) {
    if (DEMO_MODE) {
      return res.json({ status: 'skipped', reason: 'demo mode' });
    }
    try {
      const result = await syncBoards();
      // A run where every board failed is not success, even over HTTP.
      const status = result.status === 'skipped'
        ? 'skipped'
        : (result.synced === 0 && result.failed && result.failed.length ? 'failed' : 'ok');
      res.json({ ...result, status });
    } catch (err) {
      res.status(500).json({ error: 'Sync failed: ' + (err.message || String(err)) });
    }
  });

  // --- Showcase routes ---

  async function loadShowcaseDemoData() {
    return normalizeShowcaseData(
      (await readFromStorage(SHOWCASE_STORAGE_KEY)) || { entries: [], pillars: [], fetchedAt: null },
    );
  }

  // Board and showcase data are synced independently. Prefer the cached
  // showcase catalog so board requests remain available when the feed is
  // temporarily unreachable, and synthesize metadata for any category that
  // has arrived in a board before its pillar row has been refreshed.
  /**
   * Resolve pillar metadata without fetching on the read path: a stalled feed
   * would add its timeout to every board request. The hourly showcase sync
   * keeps the cache and storage fresh.
   */
  async function loadPillarData() {
    if (DEMO_MODE) return loadShowcaseDemoData();

    const cached = getCachedShowcaseData();
    if (cached) return normalizeShowcaseData(cached);

    try {
      const stored = await readFromStorage(SHOWCASE_STORAGE_KEY);
      if (stored) return normalizeShowcaseData(stored);
    } catch (err) {
      console.error('[ai-catalyst:showcase] Failed to read pillar cache:', err.message);
    }

    try {
      if (await isConfigured()) {
        return normalizeShowcaseData(
          await getShowcaseData(getShowcaseFeedUrl, getFeedToken(), storage, getAllowedFeedOrigins(), allowLoopback),
        );
      }
    } catch (err) {
      console.error('[ai-catalyst:showcase] Failed to load pillar metadata:', err.message);
    }

    return normalizeShowcaseData({ entries: [], pillars: [], fetchedAt: null });
  }

  /**
   * @openapi
   * /api/modules/ai-catalyst/showcase/config:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get showcase configuration (admin)
   *     responses:
   *       200:
   *         description: Current showcase configuration
   */
  router.get('/showcase/config', requireAdmin, async function(req, res) {
    try {
      res.json(await getShowcaseConfig(readFromStorage));
    } catch (err) {
      res.json({ feedUrl: '', configReadError: err.message });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/showcase/config:
   *   post:
   *     tags: [AI Catalyst]
   *     summary: Update showcase configuration (admin)
   *     responses:
   *       200:
   *         description: Configuration saved
   *       400:
   *         description: Validation error
   */
  router.post('/showcase/config', requireAdmin, async function(req, res) {
    try {
      const feedUrl = req.body && req.body.feedUrl;
      if (typeof feedUrl === 'string' && feedUrl.trim()) {
        validateFeedDestination(feedUrl.trim(), getAllowedFeedOrigins(), allowLoopback);
      }
      await saveShowcaseConfig(writeToStorage, req.body || {});
      res.json({ status: 'saved' });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/showcase/entries:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: List all active showcase entries with strategy pillars
   *     description: |
   *       Entries in producer `portal_v1.projects` display order. When the
   *       portal sequence is missing, malformed, partial, foreign, duplicated
   *       or contains drafts, the whole list falls back to stable ascending
   *       legacy `sortOrder` (999 default). Draft entries (status equals
   *       "draft" after trimming and lowercasing) are always excluded.
   *
   *       Each entry carries `featured` (boolean, true only for the
   *       `site_config.featured_slug` entry, independent of ordering),
   *       `publishedAt` (null or a UTC date-time string with a `Z` suffix)
   *       and an optional plain-text `diagram`. The diagram, when present,
   *       has a `description`, `nodes` with `id`/`label` and `edges` with
   *       `from`/`to`/`label`: unique node ids, connected endpoints, 1..40
   *       nodes, at most 60 edges, at most 120 Unicode code points per field,
   *       nonblank except an empty edge label. Mermaid source is never
   *       returned.
   *     responses:
   *       200:
   *         description: Entries (portal or legacy order), pillar metadata, fetch timestamp, and entry count
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 entries:
   *                   type: array
   *                   items:
   *                     type: object
   *                     properties:
   *                       slug:
   *                         type: string
   *                         description: Exact case-sensitive slug as stored; the ASCII safe subset is a client link rule, not server validation
   *                       title:
   *                         type: string
   *                       status:
   *                         type: string
   *                         enum: [active, archived]
   *                       sortOrder:
   *                         type: number
   *                         description: Legacy rank used by the fallback order
   *                       featured:
   *                         type: boolean
   *                         description: True only for the site_config featured_slug entry, independent of ordering
   *                       publishedAt:
   *                         type: string
   *                         nullable: true
   *                         description: UTC date-time with a Z suffix, or null when unknown or fallen back
   *                       diagram:
   *                         type: object
   *                         nullable: true
   *                         description: Plain-text architecture graph; present only when valid
   *                         properties:
   *                           description:
   *                             type: string
   *                           nodes:
   *                             type: array
   *                             items:
   *                               type: object
   *                               properties:
   *                                 id:
   *                                   type: string
   *                                 label:
   *                                   type: string
   *                           edges:
   *                             type: array
   *                             items:
   *                               type: object
   *                               properties:
   *                                 from:
   *                                   type: string
   *                                 to:
   *                                   type: string
   *                                 label:
   *                                   type: string
   *                       strategyPillarKey:
   *                         type: string
   *                 pillars:
   *                   type: array
   *                   items:
   *                     type: object
   *                 fetchedAt:
   *                   type: string
   *                   nullable: true
   *                 totalEntries:
   *                   type: number
   */
  router.get('/showcase/entries', requireAuth, requireScope('ai-catalyst:showcase'), async function(req, res) {
    try {
      let data;
      if (DEMO_MODE || !(await isConfigured())) {
        data = await loadShowcaseDemoData();
      } else {
        data = await getShowcaseData(getShowcaseFeedUrl, getFeedToken(), storage, getAllowedFeedOrigins(), allowLoopback);
      }

      data = normalizeShowcaseData(data);

      const entries = (data.entries || []).filter(function(e) {
        return !isDraftEntry(e);
      });

      res.json({
        entries,
        pillars: getShowcasePillars(entries, data),
        fetchedAt: data.fetchedAt,
        totalEntries: entries.length,
      });
    } catch (err) {
      console.error('[ai-catalyst:showcase] GET /entries error:', err.message);
      res.status(500).json({ error: 'Failed to load showcase data' });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/showcase/entries/{slug}:
   *   get:
   *     tags: [AI Catalyst]
   *     summary: Get a single showcase entry by slug
   *     description: |
   *       Full entry detail with its resolved strategy pillar. Returns 404
   *       for unknown slugs and for draft entries (status equals "draft"
   *       after trimming and lowercasing), the same exclusion the list and
   *       the producer's portal apply. The draft 404 is deliberate: Org Pulse
   *       has no separate draft permission, so auth and scope stay unchanged
   *       and drafts gain no new exposure through this route.
   *       The entry carries `featured`
   *       (boolean), `publishedAt` (null or a UTC date-time string with a `Z`
   *       suffix) and an optional plain-text `diagram` (description plus
   *       nodes id/label and edges from/to/label; unique node ids, connected
   *       endpoints, 1..40 nodes, at most 60 edges, at most 120 Unicode code
   *       points per field, nonblank except an empty edge label). Mermaid
   *       source is never returned.
   *     parameters:
   *       - in: path
   *         name: slug
   *         required: true
   *         schema:
   *           type: string
   *         description: Exact case-sensitive entry slug, matched as stored; the server enforces no slug grammar
   *     responses:
   *       200:
   *         description: Full entry detail with its strategy pillar
   *         content:
   *           application/json:
   *             schema:
   *               type: object
   *               properties:
   *                 entry:
   *                   type: object
   *                   properties:
   *                     slug:
   *                       type: string
   *                     title:
   *                       type: string
   *                     status:
   *                       type: string
   *                       enum: [active, archived]
   *                     sortOrder:
   *                       type: number
   *                     featured:
   *                       type: boolean
   *                     publishedAt:
   *                       type: string
   *                       nullable: true
   *                       description: UTC date-time with a Z suffix, or null
   *                     diagram:
   *                       type: object
   *                       nullable: true
   *                       description: Plain-text architecture graph; present only when valid
   *                       properties:
   *                         description:
   *                           type: string
   *                         nodes:
   *                           type: array
   *                           items:
   *                             type: object
   *                             properties:
   *                               id:
   *                                 type: string
   *                               label:
   *                                 type: string
   *                         edges:
   *                           type: array
   *                           items:
   *                             type: object
   *                             properties:
   *                               from:
   *                                 type: string
   *                               to:
   *                                 type: string
   *                               label:
   *                                 type: string
   *                     strategyPillarKey:
   *                       type: string
   *                 pillar:
   *                   type: object
   *                   nullable: true
   *       404:
   *         description: Entry not found or draft
   */
  router.get('/showcase/entries/:slug', requireAuth, requireScope('ai-catalyst:showcase'), async function(req, res) {
    try {
      let data;
      if (DEMO_MODE || !(await isConfigured())) {
        data = await loadShowcaseDemoData();
      } else {
        data = await getShowcaseData(getShowcaseFeedUrl, getFeedToken(), storage, getAllowedFeedOrigins(), allowLoopback);
      }

      data = normalizeShowcaseData(data);

      const entry = (data.entries || []).find(function(e) {
        return e.slug === req.params.slug;
      });

      // Drafts are excluded from the public list and return 404 on detail,
      // the same rule the producer's portal applies.
      if (!entry || isDraftEntry(entry)) {
        return res.status(404).json({ error: 'Entry not found' });
      }

      const pillar = getShowcasePillars(data.entries, data).find(function(p) {
        return p.pillarKey === entry.strategyPillarKey;
      });

      res.json({ entry, pillar: pillar || null });
    } catch (err) {
      console.error('[ai-catalyst:showcase] GET /entries/:slug error:', err.message);
      res.status(500).json({ error: 'Failed to load showcase entry' });
    }
  });

  /**
   * @openapi
   * /api/modules/ai-catalyst/showcase/refresh:
   *   post:
   *     tags: [AI Catalyst]
   *     summary: Force refresh showcase data from the POC Explorer feed (admin)
   *     responses:
   *       200:
   *         description: Refresh result
   */
  router.post('/showcase/refresh', requireAdmin, async function(req, res) {
    if (DEMO_MODE || !(await isConfigured())) {
      return res.json({ status: 'skipped', reason: 'Demo mode or feed not configured' });
    }

    try {
      const data = await fetchShowcaseData(await getShowcaseFeedUrl(), getFeedToken(), storage, getAllowedFeedOrigins(), allowLoopback);
      res.json({
        status: 'refreshed',
        entries: data.entries.length,
        pillars: data.pillars.length,
        fetchedAt: data.fetchedAt,
      });
    } catch (err) {
      console.error('[ai-catalyst:showcase] POST /refresh error:', err.message);
      res.status(500).json({ error: 'Failed to refresh from POC Explorer feed', details: err.message });
    }
  });

  // --- Refresh handler ---

  if (context.registerRefresh) {
    // Core prefixes the module slug, so this registers as
    // "ai-catalyst:sync-boards".
    context.registerRefresh('sync-boards', {
      order: 80,
      cadence: '1h',
      // The sync fetches the board list plus one board per month, each with
      // its own 30s abort; the registry default of 5 minutes is too tight
      // once the feed carries nine or more months.
      timeout: 600000,
      description: 'Sync monthly board data from the POC Explorer feed',
      handler: async function() {
        if (DEMO_MODE) return { status: 'skipped', reason: 'demo mode' };
        const result = await syncBoards();
        if (result.status === 'skipped') return result;
        if (result.failed && result.failed.length) {
          // Throwing is the refresh registry's retry mechanism: a returned
          // value counts as success and would advance lastSuccessfulRun,
          // silencing retries for a full cadence window.
          throw new Error(redactText(
            `Board sync failed for ${result.failed.length}/${result.total} boards — `
            + result.failed.map(f => `${f.board}: ${f.error}`).join('; '),
          ));
        }
        return { status: 'success', ...result };
      }
    });

    context.registerRefresh('showcase-sync', {
      order: 81,
      cadence: '1h',
      description: 'Sync AI Catalyst Showcase data from the POC Explorer feed',
      handler: async function() {
        // A bare return counts as success and burns the cadence window;
        // the skip shape keeps the handler due for the next tick.
        if (DEMO_MODE) return { status: 'skipped', reason: 'demo mode' };
        if (!(await isConfigured())) return { status: 'skipped', reason: 'not configured' };
        await fetchShowcaseData(await getShowcaseFeedUrl(), getFeedToken(), storage, getAllowedFeedOrigins(), allowLoopback);
      },
    });
  }

  // --- Diagnostics ---

  if (context.registerDiagnostics) {
    context.registerDiagnostics(async function() {
      const index = await readIndex();
      const boards = availableBoards(index);
      const showcaseData = await readFromStorage(SHOWCASE_STORAGE_KEY);
      const syncError = lastSyncError || (index && index.lastError) || null;
      let feedUrl = null;
      let configError = null;
      try {
        feedUrl = redactUrl(await getBoardFeedUrl());
      } catch (err) {
        configError = redactText(err.message || String(err));
      }
      return {
        configured: await isConfigured(),
        demoMode: DEMO_MODE,
        lastSyncTime,
        lastSyncAttemptTime: lastSyncAttemptTime || (index && index.lastAttemptedAt) || null,
        lastSyncError: syncError ? redactText(syncError) : null,
        syncRunning,
        configError,
        boardCount: boards.length,
        rejectedBoardCount: (index.boards?.length ?? 0) - boards.length,
        boards,
        feed: {
          url: feedUrl,
          tokenConfigured: !!getFeedToken(),
        },
        showcase: {
          configured: await isConfigured(),
          dataExists: !!showcaseData,
          entryCount: showcaseData?.entries?.length || 0,
          pillarCount: showcaseData?.pillars?.length || 0,
          fetchedAt: showcaseData?.fetchedAt || null,
        }
      };
    });
  }

  // --- Export hook ---

  if (context.registerExport) {
    context.registerExport(async function(addFile, exportStorage) {
      const index = await exportStorage.readFromStorage(INDEX_PATH);
      if (!index) return;
      addFile(INDEX_PATH, index);

      const boards = (index && index.boards) || [];
      for (const b of boards) {
        const data = await exportStorage.readFromStorage(`${STORAGE_PREFIX}/boards/${b.month}.json`);
        if (data) {
          addFile(`${STORAGE_PREFIX}/boards/${b.month}.json`, data);
        }
      }

      const showcaseData = await exportStorage.readFromStorage(SHOWCASE_STORAGE_KEY);
      if (showcaseData) {
        addFile(SHOWCASE_STORAGE_KEY, showcaseData);
      }
    });
  }
};

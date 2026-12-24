const { createFeedClient, FeedError } = require('../feed-client');

const STORAGE_KEY = 'ai-catalyst/showcase/showcase-data.json';
const CACHE_TTL = 5 * 60 * 1000;
// Read routes must degrade to stored data quickly when the showcase host is
// unreachable — only the sync paths wait out the full fetch timeout.
const READ_PATH_TIMEOUT_MS = 5000;

const ENTRY_COLUMN_MAP = {
  slug: 'slug',
  title: 'title',
  status: 'status',
  sort_order: 'sortOrder',
  short_summary: 'shortSummary',
  customer_problem: 'customerProblem',
  solution_summary: 'solutionSummary',
  capability_tags: 'capabilityTags',
  customer_need_tags: 'customerNeedTags',
  strategy_pillar_key: 'strategyPillarKey',
  lineage: 'lineage',
  openshift_story: 'openshiftStory',
  open_source_story: 'openSourceStory',
  ubi_story: 'ubiStory',
  demo_video_url: 'demoVideoUrl',
  poster_image_url: 'posterImageUrl',
  github_url: 'githubUrl',
  quay_url: 'quayUrl',
  blog_url: 'blogUrl',
  org_pulse_url: 'orgPulseUrl',
  other_resource_urls: 'otherResourceUrls',
  search_keywords: 'searchKeywords',
  known_good_with: 'knownGoodWith',
  sales_notes: 'salesNotes',
};

const PILLAR_COLUMN_MAP = {
  pillar_key: 'pillarKey',
  title: 'title',
  short_title: 'shortTitle',
  summary: 'summary',
  sort_order: 'sortOrder',
  visual_url: 'visualUrl',
  color: 'color',
};

// Portal v1 producer limits (docs/guides/feeds.md): a graph outside these
// limits is omitted in full, failure localized to the one diagram.
const DIAGRAM_MAX_NODES = 40;
const DIAGRAM_MAX_EDGES = 60;
const DIAGRAM_MAX_TEXT = 120;

// published_at: real ISO UTC date-time with seconds, optional 1-6 fractional
// digits, Z or +00:00; nonzero offsets are rejected. Capture groups feed the
// component checks in isValidPublishedAt.
const PUBLISHED_AT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,6})?(Z|\+00:00)$/;

// Keep the fallback palette stable. The key-based hash means a new pillar can
// be added to the feed without needing a code change just to get a colour.
const PILLAR_FALLBACK_COLORS = [
  '#3b82f6', // blue
  '#a855f7', // purple
  '#22c55e', // green
  '#f59e0b', // amber
  '#06b6d4', // cyan
  '#ec4899', // pink
  '#ef4444', // red
  '#14b8a6', // teal
  '#f97316', // orange
  '#6366f1', // indigo
];

const KNOWN_PILLAR_COLORS = {
  'model-inference': '#3b82f6',
  'model-customization': '#a855f7',
  'agentic-ai': '#22c55e',
  'management-observability-security': '#f59e0b',
  'data-science-engineering': '#06b6d4',
};

const ARRAY_FIELDS = new Set([
  'capabilityTags', 'customerNeedTags', 'searchKeywords',
  'knownGoodWith', 'githubUrl', 'quayUrl', 'otherResourceUrls',
]);

let _cache = null;

/**
 * Parse a list field from the POC Explorer showcase feed. Feed rows keep
 * native arrays, but string forms are accepted for robustness: the current
 * feed joins with ", " and values from the old sheet era are pipe-joined.
 */
function parseArrayField(value) {
  if (Array.isArray(value)) {
    return value.map(s => s.trim()).filter(Boolean);
  }
  if (!value || typeof value !== 'string') return [];
  const parts = value.includes('|') ? value.split('|') : value.split(', ');
  return parts.map(s => s.trim()).filter(Boolean);
}

function mapRow(row, columnMap) {
  const obj = {};
  const source = row || {};
  for (const [header, key] of Object.entries(columnMap)) {
    const raw = source[header];
    if (ARRAY_FIELDS.has(key)) {
      if (raw != null && typeof raw !== 'string' && !(Array.isArray(raw) && raw.every(s => typeof s === 'string'))) {
        throw new FeedError(`invalid showcase field "${header}" — expected a string or an array of strings`);
      }
      obj[key] = parseArrayField(raw);
    } else {
      if (raw != null && typeof raw === 'object') {
        throw new FeedError(`invalid showcase field "${header}" — expected a scalar value`);
      }
      let val = String(raw === undefined || raw === null ? '' : raw).trim();
      if (key === 'sortOrder') {
        const n = parseInt(val, 10);
        val = Number.isFinite(n) ? n : 999;
      }
      obj[key] = val;
    }
  }
  return obj;
}

function humanizePillarKey(key) {
  return String(key || '')
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function getPillarColor(key) {
  const normalizedKey = String(key || '').trim().toLowerCase();
  if (KNOWN_PILLAR_COLORS[normalizedKey]) return KNOWN_PILLAR_COLORS[normalizedKey];

  // A small deterministic hash is preferable to an index-based choice here:
  // inserting a new pillar should not change the colours of existing pillars.
  let hash = 0;
  for (let i = 0; i < normalizedKey.length; i++) {
    hash = ((hash << 5) - hash + normalizedKey.charCodeAt(i)) | 0;
  }
  const index = (hash >>> 0) % PILLAR_FALLBACK_COLORS.length;
  return PILLAR_FALLBACK_COLORS[index];
}

function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim());
}

function normalizePillar(pillar) {
  const source = pillar && typeof pillar === 'object' ? pillar : {};
  const pillarKey = String(source.pillarKey || '').trim();
  if (!pillarKey) return null;

  const title = String(source.title || '').trim() || humanizePillarKey(pillarKey);
  const shortTitle = String(source.shortTitle || '').trim() || title;
  const sortOrder = Number(source.sortOrder);

  return {
    ...source,
    pillarKey,
    title,
    shortTitle,
    summary: String(source.summary || '').trim(),
    sortOrder: Number.isFinite(sortOrder) ? sortOrder : 999,
    visualUrl: String(source.visualUrl || '').trim(),
    color: isHexColor(source.color) ? source.color.trim().toLowerCase() : getPillarColor(pillarKey),
  };
}

/**
 * Build the shared pillar catalog used by board and showcase responses.
 *
 * Feed pillar metadata is authoritative when present, but category keys referenced
 * by data are also represented so a new pillar can be used before its metadata
 * row is refreshed. This keeps the data visible and gives it deterministic
 * display metadata until the feed catches up.
 */
function mergePillarMetadata(pillars, referencedKeys) {
  const byKey = new Map();

  for (const pillar of Array.isArray(pillars) ? pillars : []) {
    const normalized = normalizePillar(pillar);
    if (!normalized) continue;
    const existing = byKey.get(normalized.pillarKey);
    byKey.set(normalized.pillarKey, existing ? { ...existing, ...normalized } : normalized);
  }

  for (const key of Array.isArray(referencedKeys) ? referencedKeys : []) {
    const pillarKey = String(key || '').trim();
    if (!pillarKey || byKey.has(pillarKey)) continue;
    byKey.set(pillarKey, normalizePillar({ pillarKey }));
  }

  return [...byKey.values()].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
    return orderDiff || a.pillarKey.localeCompare(b.pillarKey);
  });
}

function getReferencedPillarKeys(entries, candidates) {
  const keys = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (entry && entry.strategyPillarKey) keys.add(String(entry.strategyPillarKey).trim());
  }
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    if (candidate && candidate.category) keys.add(String(candidate.category).trim());
  }
  return [...keys].filter(Boolean);
}

/**
 * Single draft predicate for sequence coverage, list and detail filtering,
 * and old snapshots, matching the producer: trimmed, case-insensitive.
 */
function isDraftEntry(entry) {
  return String((entry && entry.status) ?? '').trim().toLowerCase() === 'draft';
}

function isValidPublishedAt(value) {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  const match = PUBLISHED_AT_RE.exec(value);
  if (!match) return false;
  // Component ranges are checked explicitly: Date parsing rolls invalid
  // values over (Feb 30 -> Mar 2, 24:00 -> next day) instead of rejecting.
  const [, year, month, day, hour, minute, second] = match.map(Number);
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

/** Canonical UTC form: +00:00 offsets become Z, null stays null. */
function toUtcPublishedAt(value) {
  return value === null ? null : value.replace(/\+00:00$/, 'Z');
}

function countCodePoints(value) {
  return [...value].length;
}

function isDiagramText(value) {
  // Raw length first: trimming must not mask an oversized value.
  return typeof value === 'string' && countCodePoints(value) <= DIAGRAM_MAX_TEXT && value.trim() !== '';
}

/**
 * Reconstruct a portal diagram as plain text only: description, node id/label
 * and edge from/to/label. Unique node ids, connected endpoints, 1..40 nodes,
 * <=60 edges, <=120 code points per field, nonblank except an empty edge
 * label. Any violation omits the diagram in full, localized to this entry.
 */
function normalizeDiagram(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!isDiagramText(raw.description)) return null;
  if (!Array.isArray(raw.nodes) || raw.nodes.length < 1 || raw.nodes.length > DIAGRAM_MAX_NODES) return null;

  const nodes = [];
  const ids = new Set();
  for (const node of raw.nodes) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    if (!isDiagramText(node.id) || !isDiagramText(node.label)) return null;
    const id = node.id.trim();
    if (ids.has(id)) return null;
    ids.add(id);
    nodes.push({ id, label: node.label.trim() });
  }

  // edges must be a real array: a null, object or missing value is a broken
  // graph, not an edgeless one.
  if (!Array.isArray(raw.edges)) return null;
  if (raw.edges.length > DIAGRAM_MAX_EDGES) return null;
  const edges = [];
  for (const edge of raw.edges) {
    if (!edge || typeof edge !== 'object' || Array.isArray(edge)) return null;
    if (!isDiagramText(edge.from) || !isDiagramText(edge.to)) return null;
    // Edge label may be empty; anything else follows the same raw text limit.
    if (typeof edge.label !== 'string' || countCodePoints(edge.label) > DIAGRAM_MAX_TEXT) return null;
    const from = edge.from.trim();
    const to = edge.to.trim();
    if (!ids.has(from) || !ids.has(to)) return null;
    edges.push({ from, to, label: edge.label.trim() });
  }

  return { description: raw.description.trim(), nodes, edges };
}

/**
 * Validate portal_v1.projects against the mapped entries. Projects must
 * exactly cover all non-draft rows once: exact string slugs, published_at
 * null or a real ISO UTC date-time, unknown keys ignored. Any missing,
 * malformed, partial, foreign, duplicate or draft sequence returns null and
 * the caller falls back wholesale to legacy sortOrder.
 */
function extractPortalProjects(portalV1, entries) {
  if (!portalV1 || typeof portalV1 !== 'object' || Array.isArray(portalV1)) return null;
  if (!Array.isArray(portalV1.projects)) return null;

  const nonDraftSlugs = new Set(
    (Array.isArray(entries) ? entries : []).filter(e => e && !isDraftEntry(e)).map(e => e.slug),
  );
  const seen = new Set();
  for (const project of portalV1.projects) {
    if (!project || typeof project !== 'object' || Array.isArray(project)) return null;
    if (typeof project.slug !== 'string' || !project.slug) return null;
    if (!nonDraftSlugs.has(project.slug) || seen.has(project.slug)) return null;
    if (!isValidPublishedAt(project.published_at)) return null;
    seen.add(project.slug);
  }
  if (seen.size !== nonDraftSlugs.size) return null;

  return portalV1.projects.map(project => {
    const normalized = { slug: project.slug, published_at: toUtcPublishedAt(project.published_at ?? null) };
    const diagram = normalizeDiagram(project.diagram);
    if (diagram) normalized.diagram = diagram;
    return normalized;
  });
}

/**
 * Single owner of showcase normalization, run on fresh fetches, the cache,
 * stored data, demo data and every list/detail read. Derives the portal
 * display order (legacy sortOrder fallback), the featured flag, publishedAt
 * and the optional plain-text diagram, and tolerates old data: mermaidSource
 * is ignored and stale derived fields are recomputed.
 */
function normalizeShowcaseData(data) {
  const source = data && typeof data === 'object' ? data : {};
  const rawEntries = Array.isArray(source.entries) ? source.entries : [];
  const pillars = mergePillarMetadata(
    source.pillars,
    getReferencedPillarKeys(rawEntries, []),
  );

  const featuredSlug = typeof source.featuredSlug === 'string' && source.featuredSlug.trim()
    ? source.featuredSlug.trim()
    : null;

  // Portal order requires unique valid raw slugs even from the cache or an
  // old store: with duplicates the portal Map would collapse rows, so the
  // legacy fallback keeps every stored row instead.
  const uniqueSlugs = new Set();
  let slugsUnique = true;
  for (const entry of rawEntries) {
    const slug = entry && entry.slug;
    if (typeof slug !== 'string' || !slug || uniqueSlugs.has(slug)) {
      slugsUnique = false;
      break;
    }
    uniqueSlugs.add(slug);
  }
  // The portal sequence and the featured badge map independently: a fallen-
  // back order never moves the badge.
  const projects = slugsUnique ? extractPortalProjects(source.portalV1, rawEntries) : null;

  let ordered;
  if (projects) {
    const bySlug = new Map(rawEntries.map(e => [e.slug, e]));
    ordered = [
      ...projects.map(p => bySlug.get(p.slug)),
      ...rawEntries.filter(isDraftEntry),
    ];
  } else {
    ordered = [...rawEntries].sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
  }

  // One lookup per entry: the projects already carry normalized diagrams.
  const projectBySlug = new Map((projects || []).map(p => [p.slug, p]));

  const entries = ordered.map(entry => {
    const normalized = { ...entry };
    delete normalized.mermaidSource;
    normalized.featured = featuredSlug != null && normalized.slug === featuredSlug;
    const project = projectBySlug.get(normalized.slug);
    normalized.publishedAt = project ? project.published_at : null;
    if (project && project.diagram) normalized.diagram = project.diagram;
    else delete normalized.diagram;
    return normalized;
  });

  const result = { ...source, entries, pillars, fetchedAt: source.fetchedAt || null };
  if (featuredSlug) result.featuredSlug = featuredSlug;
  else delete result.featuredSlug;
  if (projects) result.portalV1 = { projects };
  else delete result.portalV1;
  return result;
}

/** Fetch and map the showcase feed, then publish it to the cache and storage. */
async function fetchShowcaseData(baseUrl, token, storage, allowedOrigins, allowLoopback, timeoutMs) {
  const client = createFeedClient({ baseUrl, token, allowedOrigins, allowLoopback, timeoutMs });
  const payload = await client.getShowcase();

  // The producer validates slug and pillar_key at load time, so a non-string
  // or missing identity means a degraded feed: reject the payload instead of
  // stringifying it, which would silently collapse rows and wipe the stored
  // catalog.
  for (const row of payload.showcase_entries) {
    if (typeof row.slug !== 'string' || !row.slug.trim()) {
      throw new FeedError('unexpected response shape from /feed/showcase.json — every "showcase_entries" row must carry a non-empty string slug');
    }
  }
  const entries = payload.showcase_entries.map(row => mapRow(row, ENTRY_COLUMN_MAP));
  const slugs = new Set();
  for (const entry of entries) {
    if (slugs.has(entry.slug)) {
      throw new FeedError(`unexpected response shape from /feed/showcase.json — duplicate slug "${entry.slug}" in "showcase_entries"`);
    }
    slugs.add(entry.slug);
  }

  for (const row of payload.strategy_pillars) {
    if (typeof row.pillar_key !== 'string' || !row.pillar_key.trim()) {
      throw new FeedError('unexpected response shape from /feed/showcase.json — every "strategy_pillars" row must carry a non-empty string pillar_key');
    }
  }
  const pillars = payload.strategy_pillars.map(row => mapRow(row, PILLAR_COLUMN_MAP));

  const raw = {
    entries,
    pillars,
    fetchedAt: new Date().toISOString(),
    // normalizeShowcaseData owns portal validation: an invalid or absent
    // sequence falls back to legacy order and nothing invalid is persisted.
    portalV1: payload.portal_v1,
  };
  const featuredSlug = payload.site_config && typeof payload.site_config.featured_slug === 'string'
    ? payload.site_config.featured_slug.trim()
    : '';
  if (featuredSlug) raw.featuredSlug = featuredSlug;

  const result = normalizeShowcaseData(raw);

  // Publish the fresh data before persisting it: a PVC write failure must not
  // leave the read path serving the previous catalog while the feed is healthy.
  _cache = { data: result, ts: Date.now() };
  if (storage) {
    await storage.writeToStorage(STORAGE_KEY, result);
  }

  return result;
}

async function getShowcaseData(baseUrl, token, storage, allowedOrigins, allowLoopback, timeoutMs = READ_PATH_TIMEOUT_MS) {
  if (_cache && Date.now() - _cache.ts < CACHE_TTL) {
    return _cache.data;
  }

  try {
    // A warm cache must not depend on reading configuration from the PVC.
    const url = typeof baseUrl === 'function' ? await baseUrl() : baseUrl;
    return await fetchShowcaseData(url, token, storage, allowedOrigins, allowLoopback, timeoutMs);
  } catch (err) {
    if (_cache) {
      console.error('[ai-catalyst:showcase] Feed fetch failed, using cached data:', err.message);
      return _cache.data;
    }

    if (storage) {
      const stored = await storage.readFromStorage(STORAGE_KEY);
      if (stored) {
        console.error('[ai-catalyst:showcase] Feed fetch failed, using stored fallback:', err.message);
        const normalized = normalizeShowcaseData(stored);
        _cache = { data: normalized, ts: 0 };
        return normalized;
      }
    }

    throw err;
  }
}

function clearCache() {
  _cache = null;
}

/** Return the in-memory catalog, or null when no fetch has succeeded yet. */
function getCachedShowcaseData() {
  return _cache ? _cache.data : null;
}

module.exports = {
  fetchShowcaseData,
  getShowcaseData,
  clearCache,
  getCachedShowcaseData,
  parseArrayField,
  mapRow,
  humanizePillarKey,
  getPillarColor,
  normalizePillar,
  mergePillarMetadata,
  getReferencedPillarKeys,
  isDraftEntry,
  isValidPublishedAt,
  normalizeDiagram,
  extractPortalProjects,
  normalizeShowcaseData,
  READ_PATH_TIMEOUT_MS,
  ENTRY_COLUMN_MAP,
  PILLAR_COLUMN_MAP,
  ARRAY_FIELDS,
  STORAGE_KEY,
  DIAGRAM_MAX_NODES,
  DIAGRAM_MAX_EDGES,
  DIAGRAM_MAX_TEXT,
};

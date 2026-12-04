const yaml = require('js-yaml');
const { createJiraClient } = require('../../../shared/server/jira');
const { githubFor } = require('./release-epic');

// Keep these queries aligned with readiness-detector/constants.py.
const SCAN_JQL = 'project in (AIPCC, RHAI) AND issuetype = Epic AND labels = release-automation AND status != Closed';
const ALL_CHILD_TASKS_JQL = epicKey => (
  `project in (AIPCC, RHAI) AND issuetype = Task AND (parent = ${epicKey} OR "Epic Link" = ${epicKey})`
);
const MARKER_TRIGGERED = 'PipelineRun triggered:';
const MPP_NAMESPACE = 'rhel-ai-cicd--claudio';
const ITUP_NAMESPACE = 'aipcc-claudio--runtime-int';
const MPP_CONSOLE_BASE_URL = process.env.CLAUDIO_CONSOLE_BASE_URL
  || 'https://console-openshift-console.apps.mpp-e1-preprod.syvu.p1.openshiftapps.com';
const ITUP_CONSOLE_BASE_URL = 'https://console-openshift-console.apps.prod-stable-spoke1-dc-iad2.itup.redhat.com';
const CONSOLE_BASE_URL_BY_NAMESPACE = new Map([
  [MPP_NAMESPACE, MPP_CONSOLE_BASE_URL],
  [ITUP_NAMESPACE, ITUP_CONSOLE_BASE_URL],
]);
const SUMO_INDEX_BY_NAMESPACE = new Map([
  [MPP_NAMESPACE, 'rh_paas_preprod'],
  [ITUP_NAMESPACE, 'rh_paas'],
]);
const SUMO_UI_BASE_URL = process.env.SUMOLOGIC_UI_BASE_URL || 'https://rhcorporate.sumologic.com';
const DNS_LABEL = /^[a-z0-9](?:[-a-z0-9]*[a-z0-9])?$/;
const JIRA_KEY_PATTERN = /\b(?:AIPCC|RHAI)-\d+\b/g;
const COMMENT_CACHE_TTL = 60000;
const PAYLOAD_CACHE_TTL = 60000;
const pipelineRunCommentCache = new Map();

// Stale-while-revalidate: a cached value is served immediately even when
// expired, while a background rebuild refreshes it. The dashboard stays fast
// at the cost of briefly serving data that is up to one cycle old.
function createPayloadCache(ttl = PAYLOAD_CACHE_TTL) {
  let entry = null;
  let generation = 0;

  function refresh(builder, { background = false } = {}) {
    const currentGeneration = generation;
    const previous = entry?.value ? entry : null;
    const promise = builder()
      .then(value => {
        if (generation === currentGeneration) {
          entry = { value, expiresAt: Date.now() + ttl };
        }
        return value;
      })
      .catch(err => {
        if (generation === currentGeneration) entry = previous;
        if (background) {
          console.error('[release-status] Background refresh failed, serving cached data:', err.message);
          return previous?.value;
        }
        throw err;
      });
    entry = { promise };
    return promise;
  }

  const buildCached = async function (builder) {
    if (entry?.value && entry.expiresAt > Date.now()) return entry.value;
    if (entry?.promise) return entry.promise;
    if (entry?.value) {
      const stale = entry.value;
      refresh(builder, { background: true });
      return stale;
    }
    return refresh(builder);
  };
  buildCached.invalidate = () => {
    entry = null;
    generation += 1;
  };
  return buildCached;
}

const EPIC_FIELDS = 'key,summary,status,labels,description,assignee,created,updated';
const CHILD_FIELDS = 'key,summary,status,labels,issuetype,created,updated';
const PRODUCT_GROUPS = [
  { key: 'rhaiis', label: 'RHAII' },
  { key: 'rhel-ai', label: 'RHEL AI' },
  { key: 'base-images', label: 'Base Images' },
];
const PRODUCT_LABELS = {
  torch: 'Torch',
  guidellm: 'GuideLLM',
  docling: 'Docling',
  'ai-hub': 'AI Hub',
  'agentic-base-images': 'Agentic Base Images',
};

// Local demo data illustrates the GitHub PR link without touching Jira or PMC.
const DEMO_EPIC = 'RHAI-999000';
const DEMO_CARD = 'RHAI-999001';
const demoReleaseStatus = {
  demo: true,
  total: 1,
  groups: [{
    key: 'rhaiis',
    label: 'RHAII',
    epics: [{
      key: DEMO_EPIC,
      summary: 'Sample RHAII 3.6.0 release (demo)',
      status: { name: 'In Progress', category: 'indeterminate' },
      labels: ['release-automation'],
      assignee: 'Demo user',
      details: { product: 'rhaiis', version: '3.6.0', branch: '3.6', target: 'prod' },
      children: [{
        key: DEMO_CARD,
        summary: 'Release rhaiis 3.6.0 (prod) — sample card',
        status: { name: 'Triggered', category: 'indeterminate' },
        labels: ['triggered'],
        issue_type: 'Task',
      }],
    }],
  }],
};
const demoPullRequest = {
  number: 42,
  title: 'Sample release PR (demo)',
  state: 'merged',
  url: 'https://github.com/red-hat-data-services/aipcc-product-management-configs/pull/42',
  source_branch: `${DEMO_CARD}-release`,
};
const demoReleaseLinks = {
  [DEMO_EPIC]: { pull_requests: [demoPullRequest], pipeline_runs: [] },
  [DEMO_CARD]: { pull_requests: [demoPullRequest], pipeline_run: null },
};

function extractAdfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  if (!Array.isArray(node.content)) return '';
  return node.content.map(extractAdfText).join('');
}

function walkAdf(node, type, result = []) {
  if (!node || typeof node !== 'object') return result;
  if (node.type === type) result.push(node);
  for (const child of node.content || []) walkAdf(child, type, result);
  return result;
}

function parseMetadata(description) {
  if (!description) return {};

  const blocks = typeof description === 'object' ? walkAdf(description, 'codeBlock') : [];
  const candidates = blocks
    .filter(block => ['yaml', 'yml', ''].includes(block.attrs?.language || ''))
    .map(extractAdfText);
  const text = typeof description === 'string' ? description : extractAdfText(description);
  const fenced = text.match(/```(?:yaml|yml)?\s*\n([\s\S]*?)```/);
  if (fenced) candidates.push(fenced[1]);

  for (const candidate of candidates) {
    try {
      const parsed = yaml.load(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // A malformed description should not hide an otherwise visible epic.
    }
  }
  return {};
}

function productGroup(product, summary = '') {
  const value = String(product || '').toLowerCase().replace(/[_\s]/g, '-');
  if (value === 'rhaii' || value === 'rhaiis' || value.includes('rhaiis')) return 'rhaiis';
  if (value === 'rhelai' || value === 'rhel-ai' || value.includes('rhel-ai')) return 'rhel-ai';
  if (value === 'baseimages' || value === 'base-images' || value.includes('base-image')) return 'base-images';

  const summaryValue = summary.toLowerCase();
  if (summaryValue.includes('rhaiis') || summaryValue.includes('rhaii')) return 'rhaiis';
  if (summaryValue.includes('rhel ai') || summaryValue.includes('rhel-ai')) return 'rhel-ai';
  if (summaryValue.includes('base image')) return 'base-images';
  return null;
}

function productLabel(key) {
  if (PRODUCT_LABELS[key]) return PRODUCT_LABELS[key];
  return key.split('-').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(' ');
}

function groupEpics(epics) {
  const grouped = PRODUCT_GROUPS.map(group => ({ ...group, epics: [] }));
  const groupsByKey = new Map(grouped.map(group => [group.key, group]));
  const dynamicGroups = new Map();

  for (const epic of epics) {
    let key = productGroup(epic.details.product, epic.summary);
    if (!key) key = String(epic.details.product || '').trim().toLowerCase().replace(/[_\s]/g, '-') || 'other';
    let group = groupsByKey.get(key) || dynamicGroups.get(key);
    if (!group) {
      group = { key, label: key === 'other' ? 'Other' : productLabel(key), epics: [] };
      dynamicGroups.set(key, group);
    }
    group.epics.push(epic);
  }

  const dynamic = [...dynamicGroups.values()].sort((left, right) => left.label.localeCompare(right.label));
  return [...grouped, ...dynamic];
}

function statusDetails(status) {
  return {
    name: status?.name || '',
    category: status?.statusCategory?.key || null,
  };
}

function transformEpic(issue, children) {
  const fields = issue.fields || {};
  const metadata = parseMetadata(fields.description);
  return {
    key: issue.key,
    summary: fields.summary || '',
    status: statusDetails(fields.status),
    labels: Array.isArray(fields.labels) ? fields.labels : [],
    assignee: fields.assignee?.displayName || 'Unassigned',
    created: fields.created || null,
    updated: fields.updated || null,
    details: {
      product: metadata.product || null,
      version: metadata.version == null ? null : String(metadata.version),
      branch: metadata.branch == null ? null : String(metadata.branch),
      release_type: metadata.release_type || null,
      advisory_type: metadata.advisory_type || null,
      target: metadata.target || null,
      tenant: metadata.tenant || null,
      application: metadata.application || null,
    },
    children: children.map(transformChild),
  };
}

function transformChild(issue) {
  const fields = issue.fields || {};
  return {
    key: issue.key,
    summary: fields.summary || '',
    status: statusDetails(fields.status),
    labels: Array.isArray(fields.labels) ? fields.labels : [],
    issue_type: fields.issuetype?.name || 'Task',
    created: fields.created || null,
    updated: fields.updated || null,
  };
}

// Sumo stores the kubernetes.* fields as JSON, so extract them before filtering.
function sumoLogsUrl({ namespace, name, triggered_at }) {
  const index = SUMO_INDEX_BY_NAMESPACE.get(namespace);
  if (!index) return null;
  const query = [
    `_index=${index} _sourceCategory=openshift`,
    '| json "kubernetes.namespace_name" as ns',
    '| json "kubernetes.pod_name" as pod',
    '| json "message" as log_message nodrop',
    `| where ns="${namespace}" and pod matches "${name}*"`,
    '| fields _messagetime, log_message',
  ].join('\n');
  const params = new URLSearchParams({ query });
  let start = '-7d';
  if (triggered_at) {
    const triggered = Date.parse(triggered_at.endsWith('Z') ? triggered_at : `${triggered_at}Z`);
    if (!Number.isNaN(triggered)) {
      const hours = Math.max(1, Math.ceil((Date.now() - (triggered - 15 * 60 * 1000)) / 3600000));
      start = hours >= 48 ? `-${Math.ceil(hours / 24)}d` : `-${hours}h`;
    }
  }
  params.set('startTime', start);
  return `${SUMO_UI_BASE_URL}/log-search/create?${params.toString()}`;
}

// Keep the marker and namespace/name validation aligned with
// readiness-detector/scripts/epic_parser.py: the newest comment carrying the
// marker wins, and a malformed reference yields no link.
function parsePipelineRunRef(comments) {
  const ordered = [...(comments || [])].sort((left, right) =>
    String(right.created || '').localeCompare(String(left.created || '')));
  for (const comment of ordered) {
    const body = extractAdfText(comment.body);
    const markerIndex = body.indexOf(MARKER_TRIGGERED);
    if (markerIndex === -1) continue;
    const reference = body.slice(markerIndex + MARKER_TRIGGERED.length).trim().split(/\s+/)[0] || '';
    const separator = reference.indexOf('/');
    const namespace = separator === -1 ? '' : reference.slice(0, separator);
    const name = separator === -1 ? '' : reference.slice(separator + 1);
    if (!namespace || !name || name.includes('/')) continue;
    if (!DNS_LABEL.test(namespace) || !DNS_LABEL.test(name)) continue;
    const at = body.match(/at (\d{4}-\d{2}-\d{2}T[\d:.]+Z?)/);
    const triggered_at = at ? at[1] : null;
    const consoleBaseUrl = CONSOLE_BASE_URL_BY_NAMESPACE.get(namespace);
    if (!consoleBaseUrl) return null;
    return {
      namespace,
      name,
      url: `${consoleBaseUrl}/k8s/ns/${namespace}/tekton.dev~v1~PipelineRun/${name}`,
      logs_url: sumoLogsUrl({ namespace, name, triggered_at }),
      triggered_at,
    };
  }
  return null;
}

async function fetchPipelineRunRef(jira, key) {
  if (typeof jira.jiraRequest !== 'function') return null;
  const cached = pipelineRunCommentCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const payload = await jira.jiraRequest(`/rest/api/3/issue/${key}/comment?maxResults=100&orderBy=-created`);
  const value = parsePipelineRunRef(payload?.comments);
  pipelineRunCommentCache.set(key, { value, expiresAt: Date.now() + COMMENT_CACHE_TTL });
  return value;
}

function fetchPipelineRunRefs(jira, keys) {
  const refs = new Map();
  const pending = [...keys];
  async function fetchNext() {
    for (;;) {
      const key = pending.shift();
      if (!key) return;
      try {
        refs.set(key, await fetchPipelineRunRef(jira, key));
      } catch (err) {
        console.error(`[release-status] Failed to fetch comments for ${key}:`, err.message);
      }
    }
  }
  return Promise.all(Array.from({ length: Math.min(6, pending.length) }, fetchNext)).then(() => refs);
}

function jiraKeysIn(text) {
  return new Set([...String(text || '').matchAll(JIRA_KEY_PATTERN)].map(match => match[0]));
}

function matchPullRequests(keys, pullRequests) {
  const wanted = new Set(keys);
  const byNumber = new Map();
  for (const pr of pullRequests || []) {
    const referenced = [...jiraKeysIn(pr.title), ...jiraKeysIn(pr.source_branch)];
    if (!referenced.some(key => wanted.has(key))) continue;
    if (!byNumber.has(pr.number)) byNumber.set(pr.number, pr);
  }
  return [...byNumber.values()].sort((left, right) =>
    String(right.created_at || '').localeCompare(String(left.created_at || '')));
}

const RELEASE_TITLE_PATTERN = /release/i;
const FALLBACK_WINDOW_BEFORE_MS = 15 * 60 * 1000;
const FALLBACK_WINDOW_AFTER_MS = 4 * 60 * 60 * 1000;

function parseTimestamp(value) {
  if (!value) return NaN;
  return Date.parse(value.endsWith('Z') ? value : `${value}Z`);
}

function sameProduct(text, product) {
  if (!product) return false;
  const group = productGroup(text, text);
  if (group !== null && group === productGroup(product)) return true;
  const normalize = value => String(value || '').toLowerCase().replace(/[-_\s]/g, '');
  return normalize(text).includes(normalize(product));
}

function versionIn(text, version) {
  if (!version) return false;
  const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\d.])${escaped}(?![\\d.])`).test(String(text || ''));
}

function titleMentionsRelease(text, { product, version }) {
  if (!RELEASE_TITLE_PATTERN.test(text)) return false;
  if (!version) return false;
  if (!sameProduct(text, product)) return false;
  return versionIn(text, version);
}

// Older flows keyed their PRs to the epic instead of the readiness card, so
// key matching leaves them invisible. Attribute such PRs to the card whose
// PipelineRun was executing when the PR was filed: the title must mention the
// epic's product, version, and "release", and the creation time must fall in
// the card's run window.
function attributePullRequests(epic, cards, pipelineRunRefs, pullRequests, claimedNumbers) {
  const claims = new Map();
  const candidates = [...(pullRequests || [])]
    .filter(pr => !claimedNumbers.has(pr.number))
    .sort((left, right) => String(left.created_at || '').localeCompare(String(right.created_at || '')));
  for (const pr of candidates) {
    if (!titleMentionsRelease(pr.title, epic.details)) continue;
    const created = parseTimestamp(pr.created_at);
    if (Number.isNaN(created)) continue;
    let best = null;
    for (const card of cards) {
      const triggered = parseTimestamp(pipelineRunRefs.get(card.key)?.triggered_at);
      if (Number.isNaN(triggered)) continue;
      if (created < triggered - FALLBACK_WINDOW_BEFORE_MS) continue;
      if (created > triggered + FALLBACK_WINDOW_AFTER_MS) continue;
      if (!best || triggered > best.triggered) best = { card, triggered };
    }
    if (best) claims.set(pr.number, best.card.key);
  }
  return claims;
}

function isVersionBumpCard(child) {
  return /bump/i.test(child.summary || '');
}

function matchVersionBumpPullRequests(epic, card, pullRequests, claimedNumbers) {
  const versions = String(card.summary || '').match(/\d+\.\d+(?:\.\d+)?/g) || [];
  if (!versions.length || !epic.details.product) return [];
  const matches = [];
  for (const pr of pullRequests || []) {
    if (claimedNumbers.has(pr.number)) continue;
    if (!/bump/i.test(pr.title)) continue;
    if (!sameProduct(pr.title, epic.details.product)) continue;
    if (!versions.some(version => versionIn(pr.title, version) || versionIn(pr.source_branch, version))) continue;
    matches.push(pr);
  }
  return matches.sort((left, right) =>
    String(right.created_at || '').localeCompare(String(left.created_at || '')));
}

function buildReleaseLinks(epics, { jira, github } = {}) {
  return (async () => {
    let pullRequests = [];
    if (github) {
      try {
        pullRequests = await github.listPullRequests();
      } catch (err) {
        console.error('[release-status] Failed to fetch PMC pull requests:', err.message);
      }
    }

    const childKeys = epics.flatMap(epic => epic.children.map(child => child.key));
    const pipelineRunRefs = await fetchPipelineRunRefs(jira, childKeys);

    const claimedNumbers = new Set();
    const links = {};
    for (const epic of epics) {
      const cardPrs = new Map();
      for (const child of epic.children) {
        const keyPrs = matchPullRequests([child.key], pullRequests);
        cardPrs.set(child.key, keyPrs);
        for (const pr of keyPrs) claimedNumbers.add(pr.number);
      }

      const fallbackCards = epic.children.filter(child =>
        cardPrs.get(child.key).length === 0 && pipelineRunRefs.get(child.key)?.triggered_at);
      const claims = attributePullRequests(epic, fallbackCards, pipelineRunRefs, pullRequests, claimedNumbers);
      for (const [number, cardKey] of claims) {
        const pr = pullRequests.find(item => item.number === number);
        cardPrs.set(cardKey, [...cardPrs.get(cardKey), pr]);
      }

      for (const child of epic.children) {
        if (cardPrs.get(child.key).length > 0 || !isVersionBumpCard(child)) continue;
        const bumpPrs = matchVersionBumpPullRequests(epic, child, pullRequests, claimedNumbers);
        if (bumpPrs.length) {
          cardPrs.set(child.key, bumpPrs);
          for (const pr of bumpPrs) claimedNumbers.add(pr.number);
        }
      }

      const epicLinks = {
        pull_requests: matchPullRequests(
          [epic.key, ...epic.children.map(child => child.key)],
          pullRequests
        ),
        pipeline_runs: [],
      };
      for (const child of epic.children) {
        const ref = pipelineRunRefs.get(child.key) || null;
        links[child.key] = {
          pull_requests: cardPrs.get(child.key),
          pipeline_run: ref,
        };
        if (ref) epicLinks.pipeline_runs.push(ref);
      }
      epicLinks.pull_requests = [...new Map(
        [...epicLinks.pull_requests, ...epic.children.flatMap(child => cardPrs.get(child.key))]
          .map(pr => [pr.number, pr])
      ).values()].sort((left, right) =>
        String(right.created_at || '').localeCompare(String(left.created_at || '')));
      epicLinks.pipeline_runs.sort((left, right) =>
        String(right.triggered_at || '').localeCompare(String(left.triggered_at || '')));
      links[epic.key] = epicLinks;
    }
    return links;
  })();
}

async function buildReleaseStatus(jira) {
  const rawEpics = await jira.fetchAllJqlResults(SCAN_JQL, EPIC_FIELDS, { maxResults: 100 });
  const epics = await Promise.all(rawEpics.map(async issue => {
    const children = await jira.fetchAllJqlResults(
      ALL_CHILD_TASKS_JQL(issue.key),
      CHILD_FIELDS,
      { maxResults: 100 }
    );
    return transformEpic(issue, children);
  }));

  const groups = groupEpics(epics);

  return {
    groups,
    total: groups.reduce((total, group) => total + group.epics.length, 0),
    generated_at: new Date().toISOString(),
  };
}

const releaseStatusPayloadCache = createPayloadCache();
const releaseLinksPayloadCache = createPayloadCache();

module.exports = function registerReleaseStatusRoutes(router, context) {
  let jira;
  function getJira() {
    if (!jira) {
      jira = createJiraClient({
        email: (context.secrets && context.secrets.JIRA_EMAIL) || '',
        token: (context.secrets && context.secrets.JIRA_TOKEN) || '',
      });
    }
    return jira;
  }

  function optionalGithub() {
    try {
      return githubFor(context);
    } catch {
      return null;
    }
  }

  /**
   * @openapi
   * /api/modules/product-builds/release-status:
   *   get:
   *     tags: [Product Builds]
   *     summary: Get ongoing release epics and child cards
   *     description: Queries Jira using the release-readiness detector's open release epic and child task queries. Served from a stale-while-revalidate cache. Links are fetched separately from /release-status/links so this response renders fast.
   *     responses:
   *       200:
   *         description: Release epics grouped by product with child card status and labels
   *       500:
   *         description: Failed to fetch release status from Jira
   */
  router.get('/release-status', async function(req, res) {
    try {
      if (process.env.DEMO_MODE === 'true') return res.json(demoReleaseStatus);
      res.json(await releaseStatusPayloadCache(() => buildReleaseStatus(getJira())));
    } catch (err) {
      console.error('[release-status] Failed to fetch Jira data:', err.message);
      res.status(500).json({ error: 'Failed to fetch release status from Jira' });
    }
  });

  /**
   * @openapi
   * /api/modules/product-builds/release-status/links:
   *   get:
   *     tags: [Product Builds]
   *     summary: Get PipelineRun and pull request links for the ongoing release epics
   *     description: Returns a map keyed by Jira issue key. Each readiness card carries the PipelineRun that triggered it (from the readiness-detector comment, with an OpenShift console link and a Sumo Logic log link when its index is known) and the matching PMC pull requests; each epic carries the aggregated links. Served from a stale-while-revalidate cache.
   *     responses:
   *       200:
   *         description: Map of issue key to PipelineRun and pull request links
   *       500:
   *         description: Failed to fetch release links
   */
  router.get('/release-status/links', async function(req, res) {
    try {
      if (process.env.DEMO_MODE === 'true') return res.json({ links: demoReleaseLinks });
      const links = await releaseLinksPayloadCache(async () => {
        const status = await releaseStatusPayloadCache(() => buildReleaseStatus(getJira()));
        const epics = status.groups.flatMap(group => group.epics);
        return buildReleaseLinks(epics, { jira: getJira(), github: optionalGithub() });
      });
      res.json({ links });
    } catch (err) {
      console.error('[release-status] Failed to fetch release links:', err.message);
      res.status(500).json({ error: 'Failed to fetch release links' });
    }
  });
};

module.exports.invalidateReleaseStatusCaches = () => {
  releaseStatusPayloadCache.invalidate();
  releaseLinksPayloadCache.invalidate();
};

module.exports._testExports = {
  SCAN_JQL,
  ALL_CHILD_TASKS_JQL,
  MARKER_TRIGGERED,
  MPP_CONSOLE_BASE_URL,
  ITUP_CONSOLE_BASE_URL,
  SUMO_UI_BASE_URL,
  parseMetadata,
  productGroup,
  transformEpic,
  groupEpics,
  parsePipelineRunRef,
  sumoLogsUrl,
  fetchPipelineRunRef,
  jiraKeysIn,
  matchPullRequests,
  attributePullRequests,
  titleMentionsRelease,
  isVersionBumpCard,
  matchVersionBumpPullRequests,
  buildReleaseLinks,
  buildReleaseStatus,
  demoReleaseStatus,
  demoReleaseLinks,
  createPayloadCache,
  clearPipelineRunCommentCache: () => pipelineRunCommentCache.clear(),
};

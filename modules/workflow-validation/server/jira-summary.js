const { INTERNAL_LABEL, INTERNAL_TEAM_ID, jiraIssueFields, jiraSearchUrl, jiraKeyClause, boundedJiraSearch, withinDeadline } = require('./bug-tickets');
const { jiraBreakdown } = require('./jira-breakdown');
const { selectedVersionFamily } = require('./opensearch');
const { issueUrl } = require('./open-priority-bugs');

const BASE = [
  'project NOT IN ("AIPCC")',
  'reporter = "712020:48618307-00f0-4ee7-bfc1-bdece5914703"'
];
const TEAM = '"Team[Team]"';
const INTERNAL_TEAM = JSON.stringify(INTERNAL_TEAM_ID);
const VALIDATION_COMPONENT = '"AI Testing + Workflow Validation"';
const DEFAULT_SCOPE = [
  ...BASE,
  `(${TEAM} NOT IN (${INTERNAL_TEAM}) OR ${TEAM} IS EMPTY)`,
  `(component NOT IN (${VALIDATION_COMPONENT}) OR component IS EMPTY)`
];
const INTERNAL_ONLY = `(${TEAM} IN (${INTERNAL_TEAM}) OR component IN (${VALIDATION_COMPONENT}))`;
const OPEN = 'statusCategory != Done';
const OPEN_BUGS = [OPEN, 'issuetype = Bug'];
const CACHE_MS = 60_000;
const SEARCH_FIELDS = ['summary', 'components', 'issuetype', 'status', 'priority', 'assignee', 'created', 'versions', 'labels'];
const versionRules = import('../lib/versions.js');

async function searchIssues(client, scope, expired) {
  const issues = new Map();
  const seenTokens = new Set();
  let token;
  do {
    if (expired()) throw new Error('Jira summary timed out');
    const params = new URLSearchParams({
      jql: scope.join(' AND ') + ' ORDER BY created DESC',
      fields: SEARCH_FIELDS.join(','),
      maxResults: '100'
    });
    if (token) params.set('nextPageToken', token);
    const page = await client.jiraRequest(`/rest/api/3/search/jql?${params}`);
    if (!Array.isArray(page?.issues)) throw new Error('Invalid Jira summary response');
    for (const issue of page.issues) {
      if (!/^[A-Z][A-Z0-9_]*-\d+$/.test(issue?.key) || !issue.fields) throw new Error('Invalid Jira issue');
      issues.set(issue.key, issue.fields);
    }
    token = page.isLast === true ? null : page.nextPageToken;
    if (token ? typeof token !== 'string' || seenTokens.has(token) : page.isLast === false) {
      throw new Error('Incomplete Jira summary pagination');
    }
    if (token) seenTokens.add(token);
  } while (token);
  return issues;
}

async function loadIssues(client, includeInternal) {
  let stopped = false;
  try {
    const [issues, internal] = await withinDeadline(Promise.all([
      searchIssues(client, includeInternal ? BASE : DEFAULT_SCOPE, () => stopped),
      includeInternal ? searchIssues(client, [...BASE, INTERNAL_ONLY], () => stopped) : new Map()
    ]));
    return { issues, internal };
  } finally {
    stopped = true;
  }
}

function releaseKey(value, parseVersion) {
  const version = parseVersion(value);
  if (!version) return null;
  const { major, minor, patch, stage, stageNumber } = version;
  return `${major}.${minor}.${patch ?? 0n}${stage ? `-${stage}.${stageNumber}` : ''}`;
}

function affectedReleaseKey(name, parseVersion) {
  if (typeof name !== 'string') return null;
  const label = name.trim().replace(/^rhoai[\s-]+/i, '').replace(/\s+rhoai(?:\s+release)?$/i, '').replace(/[ ._-]+ga$/i, '');
  return releaseKey(label, parseVersion);
}

function selectRelease(issues, version, parseVersion) {
  const selectedVersions = [version].flat().filter(Boolean);
  if (!selectedVersions.length) return { issues, filters: [] };
  const families = new Set(selectedVersions.map(selectedVersionFamily).filter(Boolean));
  const releases = new Set(selectedVersions.map(value => releaseKey(value, parseVersion)).filter(Boolean));
  const ids = new Set();
  const selected = new Map();
  for (const [key, fields] of issues) {
    const versions = Array.isArray(fields.versions) ? fields.versions : [];
    for (const jiraVersion of versions) {
      const id = String(jiraVersion?.id ?? '');
      const affected = affectedReleaseKey(jiraVersion?.name, parseVersion);
      const family = affected?.split('.').slice(0, 2).join('.');
      if (!/^\d+$/.test(id) || (!releases.has(affected) && !families.has(family))) continue;
      ids.add(id);
      selected.set(key, fields);
    }
  }
  return {
    issues: selected,
    filters: ids.size
      ? [`affectedVersion IN (${[...ids].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')})`]
      : ['affectedVersion IS EMPTY', 'affectedVersion IS NOT EMPTY']
  };
}

async function summarize(client, includeInternal, version, snapshot, testKeys) {
  const { parseVersion } = await versionRules;
  const release = selectRelease(snapshot.issues, version, parseVersion);
  const scope = [...(includeInternal ? BASE : DEFAULT_SCOPE), ...release.filters];
  let issues = release.issues;
  if (testKeys !== undefined) {
    issues = new Map([...issues].filter(([key]) => testKeys.has(key)));
    scope.push(jiraKeyClause(testKeys));
  }
  const link = (...filters) => boundedJiraSearch(jiraSearchUrl(client.JIRA_HOST, [...scope, ...filters]));
  const decisions = new Map([...issues].map(([key, fields]) => [
    key, { eligible: !snapshot.internal.has(key), details: jiraIssueFields(fields) }
  ]));
  const breakdown = jiraBreakdown([...issues.keys()], decisions, client.JIRA_HOST, includeInternal, {
    tickets: {
      total: link(),
      open: link(OPEN),
      closed: link('statusCategory = Done'),
      openBugs: link(...OPEN_BUGS),
      unassigned: link(...OPEN_BUGS, 'assignee IS EMPTY'),
      assigned: link(...OPEN_BUGS, 'assignee IS NOT EMPTY'),
      ...(includeInternal ? { internal: link(INTERNAL_ONLY) } : {})
    },
    slice(group, label) {
      if (group === 'components' && label === 'No component') return link('component IS EMPTY');
      if (group === 'priorities' && label === 'No priority') return link('priority IS EMPTY');
      const field = { components: 'component', priorities: 'priority', statuses: 'status' }[group];
      return link(`${field} = ${JSON.stringify(label)}`);
    }
  });
  return { breakdown, priority: summarizePriority([...issues.keys()], decisions, client.JIRA_HOST, {
    total: link(...OPEN_BUGS, 'priority IN ("Blocker", "Critical")'),
    blocker: link(...OPEN_BUGS, 'priority = "Blocker"'),
    critical: link(...OPEN_BUGS, 'priority = "Critical"')
  }) };
}

function summarizePriority(keys, decisions, host, links, sourceIncomplete = false) {
  const highPriority = [];
  const groups = { total: [], blocker: [], critical: [] };
  let incomplete = sourceIncomplete;
  for (const key of keys) {
    const details = decisions.get(key)?.details || {};
    const { status, type, priority, statusName, assignee, created } = details;
    if ((type && type.toLowerCase() !== 'bug') || status === 'done') continue;
    if (priority !== undefined && !['Blocker', 'Critical'].includes(priority)) continue;
    if (!type || !['new', 'indeterminate'].includes(status) || priority === undefined) {
      incomplete = true;
      continue;
    }
    groups.total.push(key);
    groups[priority.toLowerCase()].push(key);
    const timestamp = Date.parse(created);
    highPriority.push({
      key, priority, statusName, summary: details.summary,
      assignee: assignee === null ? 'Unassigned' : assignee || 'Unavailable',
      createdAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
      url: issueUrl(host, key)
    });
  }
  const unavailable = incomplete && !highPriority.length;
  return {
    total: unavailable ? null : highPriority.length, blocker: unavailable ? null : groups.blocker.length,
    critical: unavailable ? null : groups.critical.length, incomplete, issues: highPriority,
    links: typeof links === 'function' ? links(groups) : links
  };
}

function createJiraSummary(getClient) {
  const scopesByClient = new WeakMap();
  function readSnapshot(client, includeInternal, refresh) {
    if (!scopesByClient.has(client)) scopesByClient.set(client, new Map());
    const scopes = scopesByClient.get(client);
    const entry = scopes.get(includeInternal);
    if (entry && (!entry.expiresAt || (!refresh && entry.expiresAt > Date.now()))) {
      return entry.promise;
    }
    const current = {};
    current.promise = loadIssues(client, includeInternal).then(result => {
      current.expiresAt = Date.now() + CACHE_MS;
      return result;
    }).catch(error => {
      scopes.delete(includeInternal);
      throw error;
    });
    scopes.set(includeInternal, current);
    return current.promise;
  }

  async function readJiraSummary(includeInternal, refresh, version, testKeys) {
    const client = getClient();
    return summarize(client, includeInternal, version, await readSnapshot(client, includeInternal, refresh), testKeys);
  }

  readJiraSummary.issues = async (includeInternal, version, refresh = false) => {
    const snapshot = await readSnapshot(getClient(), includeInternal, refresh);
    const { parseVersion } = await versionRules;
    const { issues } = selectRelease(snapshot.issues, version, parseVersion);
    const records = new Map();
    for (const [key, fields] of issues) {
      const internalLabel = fields.labels?.includes(INTERNAL_LABEL);
      if (!includeInternal && internalLabel) continue;
      records.set(key, { eligible: !internalLabel && !snapshot.internal.has(key), details: jiraIssueFields(fields) });
    }
    return records;
  };
  return readJiraSummary;
}

module.exports = { createJiraSummary, summarizePriority };

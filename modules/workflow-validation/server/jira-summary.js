const { jiraIssueFields, jiraSearchUrl, withinDeadline } = require('./bug-tickets');
const { jiraBreakdown } = require('./jira-breakdown');
const { issueUrl } = require('./open-priority-bugs');

const BASE = [
  'project NOT IN ("AIPCC")',
  'reporter = "712020:48618307-00f0-4ee7-bfc1-bdece5914703"'
];
const TEAM = '"Team[Team]"';
const INTERNAL_TEAM = '"702f36f3-00b7-4faf-b734-ea1b6fb6d097"';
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
const SEARCH_FIELDS = ['summary', 'components', 'issuetype', 'status', 'priority', 'assignee', 'created'];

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

async function loadSummary(client, includeInternal) {
  const scope = includeInternal ? BASE : DEFAULT_SCOPE;
  let stopped = false;
  try {
    const [issues, internal] = await withinDeadline(Promise.all([
      searchIssues(client, scope, () => stopped),
      includeInternal ? searchIssues(client, [...BASE, INTERNAL_ONLY], () => stopped) : new Map()
    ]));
    const link = (...filters) => jiraSearchUrl(client.JIRA_HOST, [...scope, ...filters]);
    const decisions = new Map([...issues].map(([key, fields]) => [
      key, { eligible: !internal.has(key), details: jiraIssueFields(fields) }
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
    const highPriority = [];
    let blocker = 0;
    let critical = 0;
    let incomplete = false;
    for (const [key, { details }] of decisions) {
      const { status, type, priority, statusName, assignee, created } = details;
      if ((type && type.toLowerCase() !== 'bug') || status === 'done') continue;
      if (priority !== undefined && !['Blocker', 'Critical'].includes(priority)) continue;
      if (!type || !['new', 'indeterminate'].includes(status) || priority === undefined) {
        incomplete = true;
        continue;
      }
      if (priority === 'Blocker') blocker += 1;
      else critical += 1;
      const timestamp = Date.parse(created);
      highPriority.push({
        key, priority, statusName, summary: issues.get(key).summary,
        assignee: assignee === null ? 'Unassigned' : assignee || 'Unavailable',
        createdAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
        url: issueUrl(client.JIRA_HOST, key)
      });
    }
    const unavailable = incomplete && !highPriority.length;
    return {
      breakdown,
      priority: {
        total: unavailable ? null : highPriority.length, blocker: unavailable ? null : blocker,
        critical: unavailable ? null : critical, incomplete, issues: highPriority,
        links: {
          total: link(...OPEN_BUGS, 'priority IN ("Blocker", "Critical")'),
          blocker: link(...OPEN_BUGS, 'priority = "Blocker"'),
          critical: link(...OPEN_BUGS, 'priority = "Critical"')
        }
      }
    };
  } finally {
    stopped = true;
  }
}

function createJiraSummary(getClient) {
  const scopesByClient = new WeakMap();
  return function readJiraSummary(includeInternal, refresh) {
    const client = getClient();
    if (!scopesByClient.has(client)) scopesByClient.set(client, new Map());
    const scopes = scopesByClient.get(client);
    const entry = scopes.get(includeInternal);
    if (entry && (!entry.expiresAt || (!refresh && entry.expiresAt > Date.now()))) return entry.promise;
    const current = {};
    current.promise = loadSummary(client, includeInternal).then(result => {
      current.expiresAt = Date.now() + CACHE_MS;
      return result;
    }).catch(error => {
      scopes.delete(includeInternal);
      throw error;
    });
    scopes.set(includeInternal, current);
    return current.promise;
  };
}

module.exports = { createJiraSummary };

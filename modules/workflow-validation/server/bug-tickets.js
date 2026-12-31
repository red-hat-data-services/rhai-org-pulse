/** Resolve recorded run associations and exclude Jira tickets labelled Internal. */
const { readAll } = require('./opensearch');
const INTERNAL_LABEL = 'rca-scope-internal';
const LABEL_FILTER = `(labels IS EMPTY OR labels NOT IN ("${INTERNAL_LABEL}"))`;
const TEAM_FIELD = 'customfield_10001';
const INTERNAL_TEAM_ID = '702f36f3-00b7-4faf-b734-ea1b6fb6d097';
const VALIDATION_COMPONENT = 'AI Testing + Workflow Validation';
const COMPONENT_FILTER = `(component IS EMPTY OR component NOT IN ("${VALIDATION_COMPONENT}"))`;
const CACHE_MS = 60_000;
const MAX_CACHE_KEYS = 2000;
const JIRA_BATCH_SIZE = 100;
const JIRA_DETAIL_CONCURRENCY = 5;
const LOOKUP_TIMEOUT_MS = 10_000;
const ISSUE_FIELDS = ['labels', 'components'];
const PRIORITY_FIELDS = [...ISSUE_FIELDS, TEAM_FIELD, 'issuetype', 'status', 'priority', 'assignee', 'created', 'summary'];
const JIRA_ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;

const identity = (row) => JSON.stringify([row.suite, row.invocationId]);

/** Build the same Jira search for a row or a summary of verified keys. */
function bugSearchUrl(host, keys, { summary = false, includeInternal = false } = {}) {
  if (!keys.length) return null;
  const conditions = includeInternal ? [] : summary ? [LABEL_FILTER, COMPONENT_FILTER] : [LABEL_FILTER];
  return jiraKeySearchUrl(host, keys, conditions);
}

/** Generate a JQL search for the exact keys in a displayed group. */
function jiraKeySearchUrl(host, keys, conditions = []) {
  return jiraSearchUrl(host, [jiraKeyClause(keys), ...conditions]);
}

function jiraKeyClause(keys) {
  const safeKeys = [...new Set([...keys].filter(key => typeof key === 'string' && JIRA_ISSUE_KEY.test(key)))];
  return safeKeys.length ? `key IN (${safeKeys.join(', ')})` : 'statusCategory = Done AND statusCategory != Done';
}

function jiraSearchUrl(host, conditions) {
  try {
    const url = new URL('/issues/', host);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    url.searchParams.set('jql', conditions.join(' AND ') + ' ORDER BY created DESC');
    return url.href;
  } catch { return null; }
}

/** Keep the full JQL available when its URL would exceed the Jira gateway limit. */
function boundedJiraSearch(url) {
  if (!url || url.length <= 8000) return url;
  const location = new URL(url);
  const jql = location.searchParams.get('jql');
  location.search = '';
  return { url: location.href, jql };
}

function jiraGroupLinks(host, groups) {
  return Object.fromEntries(Object.entries(groups).map(([group, keys]) => [group, boundedJiraSearch(jiraKeySearchUrl(host, keys))]));
}

/** Bound the page's wait for Jira, including shared-client retries. */
async function withinDeadline(task) {
  let timer;
  try {
    return await Promise.race([
      task,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Jira lookup timed out')), LOOKUP_TIMEOUT_MS); })
    ]);
  } finally { clearTimeout(timer); }
}

function issueDecision(issue, includeDetails) {
  const { key, fields } = issue || {};
  if (!JIRA_ISSUE_KEY.test(key) || !Array.isArray(fields?.labels)
    || !fields.labels.every(label => typeof label === 'string')) return null;
  const eligible = !fields.labels.includes(INTERNAL_LABEL);
  const components = Array.isArray(fields.components) && fields.components.every(c => typeof c?.name === 'string')
    ? fields.components.map(c => c.name) : undefined;
  return {
    jiraKey: key,
    eligible,
    internalTeam: fields[TEAM_FIELD]?.id === INTERNAL_TEAM_ID,
    eligibleForSummary: components && !components.includes(VALIDATION_COMPONENT),
    details: includeDetails ? jiraIssueFields(fields, components) : undefined
  };
}

function jiraIssueFields(fields, components = Array.isArray(fields.components) ? fields.components.map(component => component?.name) : undefined) {
  return {
    type: fields.issuetype?.name,
    status: fields.status?.statusCategory?.key,
    statusName: fields.status?.name,
    components: components?.every(name => typeof name === 'string') ? components : undefined,
    priority: fields.priority === null ? null : fields.priority?.name,
    assignee: fields.assignee === null ? null : fields.assignee?.displayName,
    created: fields.created,
    summary: typeof fields.summary === 'string' ? fields.summary : undefined
  };
}

function isInternalJiraIssue(decision) {
  return decision?.eligible === false || decision?.eligibleForSummary === false || decision?.internalTeam === true;
}

// A ticket opened during the run counts as new even if a later finding matches it.
function recordOutcome(outcomes, key, outcome) {
  if (outcome === 'opened' || !outcomes.get(key)) outcomes.set(key, outcome);
}

/** Keep canonical issue keys for Jira and retain a recorded key for the details lookup. */
function groupBugOutcomes(keys, outcomes, recordedKeys) {
  const groups = { opened: [], existing: [], unknown: [] };
  for (const key of keys) {
    const recordedKey = recordedKeys?.get(key);
    groups[outcomes?.get(key) ?? 'unknown'].push(recordedKey && recordedKey !== key ? { key, recordedKey } : { key });
  }
  return groups;
}

function countBugOutcomes(groups) {
  return { opened: groups.opened.length, existing: groups.existing.length, unknown: groups.unknown.length };
}

function distinctBugTickets(groups) {
  const tickets = new Map();
  for (const ticket of groups.flat()) {
    if (!tickets.has(ticket.key) || !ticket.recordedKey) tickets.set(ticket.key, ticket);
  }
  return [...tickets.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function bugPreviews(host, groups, options) {
  const total = distinctBugTickets(Object.values(groups));
  return Object.fromEntries(Object.entries({ total, opened: distinctBugTickets([groups.opened]),
    existing: distinctBugTickets([groups.existing]) }).filter(([, tickets]) => tickets.length).map(([group, tickets]) => {
    const search = boundedJiraSearch(bugSearchUrl(host, tickets.map(ticket => ticket.key), options));
    return [group, { tickets, search }];
  }));
}

/** Cache verified Jira metadata, isolated to the configured Jira client. */
function createBugTickets({ getJiraClient }) {
  const cache = new Map();
  const pendingPriority = new WeakMap();
  const refreshingPriority = new WeakMap();
  let cachedClient;
  let generation = 0;

  /** Fetch Jira metadata in bounded batches; missing or inaccessible tickets stay unknown. */
  async function issuesFor(keys, refresh, lookup, includeDetails) {
    const client = getJiraClient();
    if (client !== cachedClient) { cache.clear(); cachedClient = client; }
    lookup.host = client.JIRA_HOST;
    const { decisions } = lookup;
    const fields = includeDetails ? PRIORITY_FIELDS : ISSUE_FIELDS;
    const pending = [];
    for (const key of keys) {
      const entry = !refresh && cache.get(key);
      if (entry && entry.expiresAt > Date.now() && (!includeDetails || !entry.decision || entry.decision.details)) {
        if (entry.decision) decisions.set(key, entry.decision);
      } else pending.push(key);
    }
    const current = ++generation;
    function cacheDecision(key, decision) {
      if ((cache.get(key)?.generation || 0) <= current && cachedClient === client) {
        cache.delete(key);
        cache.set(key, { decision, generation: current, expiresAt: Date.now() + CACHE_MS });
        if (cache.size > MAX_CACHE_KEYS) cache.delete(cache.keys().next().value);
      }
    }
    function remember(key, decision) {
      if (!decision || lookup.stopped) return;
      decisions.set(key, decision);
      cacheDecision(key, decision);
    }
    // Both Jira views treat keys that this refresh cannot verify as unknown.
    if (refresh && includeDetails) for (const key of pending) cacheDecision(key, null);
    for (let offset = 0; offset < pending.length; offset += JIRA_BATCH_SIZE) {
      if (lookup.stopped) return;
      const batch = pending.slice(offset, offset + JIRA_BATCH_SIZE);
      const wanted = new Set(batch);
      const verified = new Map();
      const seenTokens = new Set();
      let token;
      do {
        const page = await client.jiraRequest('/rest/api/3/search/jql', {
          method: 'POST',
          body: {
            jql: `key IN (${batch.join(', ')})`, fields, maxResults: JIRA_BATCH_SIZE,
            ...(token ? { nextPageToken: token } : {})
          }
        });
        // A timed-out lookup must not publish late results or start more requests.
        if (lookup.stopped) return;
        if (!Array.isArray(page.issues)) throw new Error('Invalid Jira response');
        for (const issue of page.issues) {
          if (!wanted.has(issue?.key)) continue;
          const decision = issueDecision(issue, includeDetails);
          if (decision) verified.set(issue.key, decision);
        }
        token = page.isLast === true ? null : page.nextPageToken;
        if (token ? typeof token !== 'string' || seenTokens.has(token) : page.isLast === false) throw new Error('Incomplete Jira pagination');
        if (token) seenTokens.add(token);
      } while (token);
      for (const [key, decision] of verified) remember(key, decision);
    }
    // Jira search can omit a recorded key even when the issue is readable by key.
    // The issue endpoint also resolves keys that changed when an issue moved.
    const missing = pending.filter(key => !decisions.has(key) && JIRA_ISSUE_KEY.test(key));
    const query = new URLSearchParams({ fields: fields.join(',') });
    for (let offset = 0; offset < missing.length && !lookup.stopped; offset += JIRA_DETAIL_CONCURRENCY) {
      await Promise.all(missing.slice(offset, offset + JIRA_DETAIL_CONCURRENCY).map(async key => {
        try {
          const issue = await client.jiraRequest(`/rest/api/3/issue/${encodeURIComponent(key)}?${query}`);
          remember(key, issueDecision(issue, includeDetails));
        } catch { /* An unreadable issue still makes the result partial. */ }
      }));
    }
  }

  async function lookupKeys(keys, { refresh, includeDetails } = {}) {
    const lookup = { decisions: new Map(), stopped: false };
    // Completed batches and cache hits remain readable if a later batch fails.
    if (keys.length) {
      try { await withinDeadline(issuesFor(keys, refresh, lookup, includeDetails)); }
      catch { /* Unverified tickets stay unknown. */ }
      finally { lookup.stopped = true; }
    }
    return lookup;
  }

  /** Resolve a bounded set of runs; never infer Internal scope from RCA category. */
  async function bugTickets(rows, { search, refresh = false, isClosed = () => false, includeKeys = false, onUnavailable = () => {} }) {
    if (!rows.length) return rows;
    const result = (row, bugTickets, keys, decisions, outcomes, recordedKeys) => {
      if (!includeKeys) return { ...row, bugTickets };
      const complete = bugTickets.status !== 'unavailable';
      const summaryKeys = keys.filter(key => decisions?.get(key)?.eligibleForSummary === true);
      const summaryGroups = groupBugOutcomes(summaryKeys, outcomes, recordedKeys);
      return { ...row, bugTickets, bugs: complete ? keys.length : null,
        hasBugs: keys.length ? true : complete ? false : null,
        _bugKeys: summaryKeys,
        _bugOccurrences: countBugOutcomes(summaryGroups),
        _bugGroups: summaryGroups,
        _bugKeysIncomplete: !complete,
        _summaryBugKeysIncomplete: keys.some(key => decisions?.get(key)?.eligibleForSummary === undefined) };
    };
    const unavailable = (row, keys = [], decisions, outcomes, recordedKeys) =>
      result(row, { status: 'unavailable' }, keys, decisions, outcomes, recordedKeys);
    const recorded = rows.filter(row => row.hasExecutions !== false);
    if (!recorded.length) return rows.map(row => unavailable(row));
    let failed = false;
    const stopped = () => failed || isClosed();
    try {
      const [executionRows, findings] = await Promise.all([
        readAll(search, 'workflow-executions', {
          query: { bool: { should: recorded.map(row => ({ bool: { filter: [
            { term: { telemetry_suite: row.suite } }, { term: { invocation_id: row.invocationId } }
          ] } })), minimum_should_match: 1 } },
          sort: [{ timestamp: 'asc' }, { execution_id: 'asc' }],
          _source: ['telemetry_suite', 'invocation_id', 'workflow']
        }, stopped),
        readAll(search, 'workflow-root-causes', {
          query: { bool: { filter: [
            { terms: { run_id: [...new Set(recorded.map(row => row.invocationId))] } },
            { exists: { field: 'bug_key' } }
          ] } },
          sort: [{ timestamp: 'asc' }, { root_cause_id: 'asc' }],
          _source: ['run_id', 'workflow', 'impacted_workflows', 'bug_key', 'action', 'opened']
        }, stopped)
      ]);
      if (isClosed()) return rows.map(row => unavailable(row));
      const scopes = new Map(recorded.map(row => [identity(row), { workflows: new Set(), outcomes: new Map(), unknown: false }]));
      const byInvocation = new Map();
      for (const row of recorded) {
        if (!byInvocation.has(row.invocationId)) byInvocation.set(row.invocationId, []);
        byInvocation.get(row.invocationId).push(row);
      }
      for (const execution of executionRows) {
        const scope = scopes.get(identity({ suite: execution.telemetry_suite, invocationId: execution.invocation_id }));
        if (!scope) continue;
        if (typeof execution.workflow === 'string' && execution.workflow) scope.workflows.add(execution.workflow);
        else scope.unknown = true;
      }
      for (const finding of findings) {
        const workflows = [finding.workflow, ...(Array.isArray(finding.impacted_workflows) ? finding.impacted_workflows : [])]
          .filter(value => typeof value === 'string' && value);
        const outcome = finding.opened === true || finding.action === 'FILED' ? 'opened'
          : ['EXISTING', 'MATCH'].includes(finding.action) ? 'existing' : null;
        for (const row of byInvocation.get(finding.run_id) || []) {
          const scope = scopes.get(identity(row));
          if (!workflows.length) { scope.unknown = true; continue; }
          if (!workflows.some(workflow => scope.workflows.has(workflow))) continue;
          const key = typeof finding.bug_key === 'string' ? finding.bug_key.trim().toUpperCase() : '';
          if (!key) continue;
          if (!JIRA_ISSUE_KEY.test(key)) { scope.unknown = true; continue; }
          recordOutcome(scope.outcomes, key, outcome);
        }
      }
      const keys = [...new Set([...scopes.values()].flatMap(scope => [...scope.outcomes.keys()]))].sort();
      const { decisions, host } = await lookupKeys(keys, { refresh });
      if (isClosed()) return rows.map(row => unavailable(row));
      return rows.map(row => {
        if (row.hasExecutions === false) return unavailable(row);
        const scope = scopes.get(identity(row));
        const currentIssues = new Map();
        const currentOutcomes = new Map();
        const recordedKeys = new Map();
        for (const [recordedKey, outcome] of scope.outcomes) {
          const decision = decisions.get(recordedKey);
          if (!decision) continue;
          recordOutcome(currentOutcomes, decision.jiraKey, outcome);
          if (recordedKey === decision.jiraKey || !currentIssues.has(decision.jiraKey)) {
            currentIssues.set(decision.jiraKey, decision);
            recordedKeys.set(decision.jiraKey, recordedKey);
          }
        }
        const eligible = [...currentIssues].filter(([, decision]) => decision.eligible).map(([key]) => key).sort();
        if (!scope.workflows.size || scope.unknown || [...scope.outcomes.keys()].some(key => !decisions.has(key))) {
          return unavailable(row, eligible, currentIssues, currentOutcomes, recordedKeys);
        }
        if (!eligible.length) return result(row, { status: 'empty' }, []);
        const url = bugSearchUrl(host, eligible);
        if (!url) return unavailable(row, eligible, currentIssues, currentOutcomes, recordedKeys);
        const groups = groupBugOutcomes(eligible, currentOutcomes, recordedKeys);
        return result(row, { status: 'ready', url, outcomes: countBugOutcomes(groups), previews: bugPreviews(host, groups) },
          eligible, currentIssues, currentOutcomes, recordedKeys);
      });
    } catch {
      failed = true;
      onUnavailable();
      return rows.map(row => unavailable(row));
    }
  }
  bugTickets.lookupPriorityIssues = async (keys, refresh) => {
    if (!keys.length) return lookupKeys(keys, { includeDetails: true });
    let client;
    try { client = getJiraClient(); }
    catch { return lookupKeys(keys, { includeDetails: true }); }
    if (refresh) {
      pendingPriority.delete(client);
      const result = lookupKeys(keys, { refresh, includeDetails: true });
      refreshingPriority.set(client, result);
      try { return await result; }
      finally {
        if (refreshingPriority.get(client) === result) refreshingPriority.delete(client);
      }
    }
    while (refreshingPriority.has(client)) await refreshingPriority.get(client);
    if (!pendingPriority.has(client)) pendingPriority.set(client, new Map());
    const pending = pendingPriority.get(client);
    const scope = JSON.stringify([...new Set(keys)].sort());
    if (!pending.has(scope)) {
      pending.set(scope, lookupKeys(keys, { includeDetails: true }).finally(() => pending.delete(scope)));
    }
    return pending.get(scope);
  };
  return bugTickets;
}

module.exports = { INTERNAL_LABEL, INTERNAL_TEAM_ID, createBugTickets, bugSearchUrl, boundedJiraSearch, jiraGroupLinks, isInternalJiraIssue, jiraSearchUrl, jiraKeyClause, jiraIssueFields, withinDeadline, bugPreviews };

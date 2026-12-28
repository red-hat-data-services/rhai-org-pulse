const { BUGS_INDEX, RUNS_INDEX, readAll } = require('./opensearch');
const { jiraBreakdown } = require('./jira-breakdown');
const { jiraGroupLinks, isInternalJiraIssue } = require('./bug-tickets');

// Jira-confirmed aliases for historical findings after the RHAI migration.
const MIGRATED_KEYS = new Map([
  ['AIPCC-27925', 'RHAI-43677'], ['AIPCC-28043', 'RHAI-43753'], ['AIPCC-28044', 'RHAI-43754'],
  ['AIPCC-33459', 'RHAI-13700'], ['AIPCC-33460', 'RHAI-13706'], ['AIPCC-33461', 'RHAI-13704'],
  ['AIPCC-33462', 'RHAI-13705'], ['RHOAIENG-100723', 'RHAI-10253'], ['RHOAIENG-101502', 'RHAI-13588'],
  ['RHOAIENG-101503', 'RHAI-13587'], ['RHOAIENG-101504', 'RHAI-13647'], ['RHOAIENG-101505', 'RHAI-13589'],
  ['RHOAIENG-101506', 'RHAI-13590'], ['RHOAIENG-101610', 'RHAI-134739'], ['RHOAIENG-101613', 'RHAI-134742'],
  ['RHOAIENG-101616', 'RHAI-134745'], ['RHOAIENG-102565', 'RHAI-135508'], ['RHOAIENG-56820', 'RHAI-101512'],
  ['RHOAIENG-72143', 'RHAI-113130'], ['RHOAIENG-81082', 'RHAI-119865'], ['RHOAIENG-81083', 'RHAI-119866'],
  ['RHOAIENG-85769', 'RHAI-123466']
]);
const OPEN_STATUSES = new Set(['new', 'indeterminate']);
const PRIORITIES = new Map([['blocker', 'Blocker'], ['critical', 'Critical']]);
const text = value => typeof value === 'string' ? value.trim() : '';
const jiraKey = value => {
  const key = text(value).toUpperCase();
  return /^[A-Z][A-Z0-9_]*-\d+$/.test(key) ? MIGRATED_KEYS.get(key) ?? key : null;
};

async function readJiraIssueDecisions(keys, lookup) {
  const { decisions } = await lookup([...new Set(keys.map(jiraKey).filter(Boolean))].sort());
  return new Map(keys.map(key => [key, decisions.get(jiraKey(key))]));
}

function matchingJiraAliases(query) {
  const search = text(query).toUpperCase();
  return search ? [...MIGRATED_KEYS].flatMap(([previous, current]) =>
    previous.includes(search) || current.includes(search) ? [previous, current] : []) : [];
}

function jiraIssueMetadata(decision) {
  const details = decision?.details;
  const assignee = details?.assignee === null ? null : text(details?.assignee) || undefined;
  return { status: text(details?.statusName) || null, assignee };
}

function issueUrl(host, key) {
  try {
    const url = new URL(`/browse/${encodeURIComponent(key)}`, host);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

async function readScopedWorkflows(search, executionQuery, findings, isClosed) {
  const invocationIds = [...new Set(findings.map(finding => text(finding.run_id)).filter(Boolean))];
  const scopes = new Map();
  for (let offset = 0; offset < invocationIds.length; offset += 500) {
    const executions = await readAll(search, RUNS_INDEX, {
      query: { bool: { filter: [executionQuery, { terms: { invocation_id: invocationIds.slice(offset, offset + 500) } }] } },
      sort: [{ timestamp: 'desc' }, { execution_id: 'asc' }],
      _source: ['invocation_id', 'workflow', 'workflow_label']
    }, isClosed);
    for (const execution of executions) {
      const { invocation_id: id, workflow } = execution;
      if (!scopes.has(id)) scopes.set(id, new Map());
      const scope = scopes.get(id);
      if (!scope.has(workflow)) scope.set(workflow, text(execution.workflow_label) || text(workflow));
    }
  }
  return scopes;
}

/** Select currently open, high-priority bugs linked to executions in the current view. */
async function readOpenPriorityBugs(search, {
  findingQuery, executionQuery, lookup, refresh, isClosed, issueKeys, occurrenceKeys, jiraHost, includeInternal
}) {
  const findings = await readAll(search, BUGS_INDEX, {
    query: findingQuery, sort: [{ timestamp: 'desc' }, { root_cause_id: 'asc' }],
    _source: ['bug_key', 'run_id', 'workflow', 'impacted_workflows', 'source']
  }, isClosed);
  const scopes = await readScopedWorkflows(search, executionQuery, findings, isClosed);
  const workflowsByKey = new Map();
  let incomplete = false;
  for (const finding of findings) {
    if (!text(finding.run_id)) {
      if (finding.source !== 'jira') incomplete = true;
      continue;
    }
    const scope = scopes.get(finding.run_id);
    if (!scope) continue;
    const workflows = [finding.workflow, ...(Array.isArray(finding.impacted_workflows) ? finding.impacted_workflows : [])]
      .map(text).filter(Boolean);
    if (!workflows.length || scope.has(undefined) || scope.has(null) || scope.has('')) incomplete = true;
    const labels = workflows.map(workflow => scope.get(workflow)).filter(Boolean);
    if (!labels.length) continue;
    const key = jiraKey(finding.bug_key);
    if (!key) { incomplete = true; continue; }
    if (!workflowsByKey.has(key)) workflowsByKey.set(key, new Set());
    for (const label of labels) workflowsByKey.get(key).add(label);
  }

  const breakdownKeys = issueKeys && [...new Set(issueKeys.map(jiraKey).filter(Boolean))].sort();
  const { decisions, host } = await lookup([...new Set([...workflowsByKey.keys(), ...(breakdownKeys || [])])], refresh);
  const linkHost = host || jiraHost;
  const issuesByKey = new Map();
  for (const [recordedKey, workflows] of workflowsByKey) {
    const decision = decisions.get(recordedKey);
    if (!decision) { incomplete = true; continue; }
    if (includeInternal === undefined ? !decision.eligible : !includeInternal && isInternalJiraIssue(decision)) continue;
    const issue = decision.details;
    const type = text(issue?.type).toLowerCase();
    if (!type) { incomplete = true; continue; }
    if (type !== 'bug' || issue.status === 'done') continue;
    const priority = PRIORITIES.get(text(issue.priority).toLowerCase());
    if (!priority) {
      if (issue.priority !== null && !text(issue.priority)) incomplete = true;
      continue;
    }
    if (!OPEN_STATUSES.has(issue.status)) { incomplete = true; continue; }
    const key = decision.jiraKey || recordedKey;
    const previous = issuesByKey.get(key);
    if (previous) {
      previous.workflows = [...new Set([...previous.workflows, ...workflows])].sort((a, b) => a.localeCompare(b, 'en'));
      continue;
    }
    const created = Date.parse(text(issue.created));
    issuesByKey.set(key, { key, priority, workflows: [...workflows].sort((a, b) => a.localeCompare(b, 'en')),
      statusName: text(issue.statusName) || null,
      assignee: issue.assignee === null ? 'Unassigned' : text(issue.assignee) || 'Unavailable',
      createdAt: Number.isFinite(created) ? new Date(created).toISOString() : null, url: issueUrl(linkHost, key) });
  }
  const issues = [...issuesByKey.values()];
  const oldestFirst = issue => issue.createdAt ? Date.parse(issue.createdAt) : Infinity;
  issues.sort((a, b) => a.priority.localeCompare(b.priority, 'en') || oldestFirst(a) - oldestFirst(b) || a.key.localeCompare(b.key, 'en'));
  const unavailable = incomplete && !issues.length;
  const blockers = issues.filter(issue => issue.priority === 'Blocker').map(issue => issue.key);
  const criticals = issues.filter(issue => issue.priority === 'Critical').map(issue => issue.key);
  const result = { total: unavailable ? null : issues.length, blocker: unavailable ? null : blockers.length,
    critical: unavailable ? null : criticals.length, incomplete, issues };
  if (!breakdownKeys) return result;

  const breakdown = jiraBreakdown(breakdownKeys, decisions, linkHost, includeInternal);
  if (occurrenceKeys) {
    const currentKeys = Object.fromEntries(Object.entries(occurrenceKeys).map(([group, keys]) => [group, keys.flatMap(raw => {
      const recorded = jiraKey(raw);
      const decision = decisions.get(recorded);
      return includeInternal === false && isInternalJiraIssue(decision) ? [] : [decision?.jiraKey || recorded];
    })]));
    breakdown.occurrenceLinks = jiraGroupLinks(linkHost, currentKeys);
  }
  return { ...result, breakdown, links: jiraGroupLinks(linkHost, {
    total: issues.map(issue => issue.key), blocker: blockers, critical: criticals
  }) };
}

module.exports = { readOpenPriorityBugs, readJiraIssueDecisions, jiraIssueMetadata, jiraKey, matchingJiraAliases, issueUrl };

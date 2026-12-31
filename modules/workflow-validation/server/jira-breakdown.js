const { bugSearchUrl, boundedJiraSearch, jiraGroupLinks, isInternalJiraIssue } = require('./bug-tickets');
const { BUGS_INDEX } = require('./opensearch');

const opened = { bool: { should: [{ term: { opened: true } }, { term: { action: 'FILED' } }], minimum_should_match: 1 } };
const existingAction = { terms: { action: ['EXISTING', 'MATCH'] } };
const occurrenceFilters = {
  opened,
  existing: { bool: { filter: [existingAction], must_not: [opened] } },
  outcomeUnknown: { bool: { must_not: [opened, existingAction] } }
};

async function readJiraIssueGroups(search, query, isClosed) {
  const keys = [];
  const occurrences = { total: [], opened: [], existing: [], outcomeUnknown: [] };
  let after;
  do {
    if (isClosed()) throw new Error('Request closed');
    const result = await search(BUGS_INDEX, {
      size: 0,
      query,
      aggs: { keys: {
        composite: {
          size: 500,
          sources: [{ key: { terms: { field: 'bug_key' } } }],
          ...(after ? { after } : {})
        },
        aggs: { occurred: {
          filter: { exists: { field: 'root_cause_id' } },
          aggs: { outcomes: { filters: { filters: occurrenceFilters } } }
        } }
      } }
    });
    const page = result.aggregations?.keys;
    if (result.timed_out || result._shards?.failed || !Array.isArray(page?.buckets)) {
      throw new Error('Incomplete Jira issue keys');
    }
    if (!page.buckets.length) break;
    for (const bucket of page.buckets) {
      const key = bucket.key.key;
      const { occurred } = bucket;
      const outcomes = occurred?.outcomes?.buckets;
      if (!outcomes || !Number.isSafeInteger(occurred.doc_count)
        || Object.keys(occurrenceFilters).some(group => !Number.isSafeInteger(outcomes[group]?.doc_count))) {
        throw new Error('Incomplete Jira occurrence groups');
      }
      keys.push(key);
      if (occurred.doc_count > 0) occurrences.total.push(key);
      for (const group of Object.keys(occurrenceFilters)) {
        if (outcomes[group].doc_count > 0) occurrences[group].push(key);
      }
    }
    if (page.after_key && page.after_key.key === after?.key) throw new Error('Repeated Jira issue cursor');
    after = page.after_key;
  } while (after);
  return { keys, occurrences };
}

const jiraFilterFields = {
  jiraComponent: { values: issue => issue.components?.length === 0 ? [null] : issue.components || [], empty: 'No component' },
  jiraStatus: { values: issue => [issue.statusName] },
  jiraPriority: { values: issue => [issue.priority], empty: 'No priority' }
};

function hasJiraFilterDetails(issue) {
  return Array.isArray(issue?.components) && issue.priority !== undefined && Boolean(issue.statusName);
}

function jiraTableFilters(keys, decisions, selected) {
  const details = keys.map(key => decisions.get(key)?.details);
  const options = {};
  const matches = [];
  for (const [field, { values, empty }] of Object.entries(jiraFilterFields)) {
    const choices = new Map();
    const matching = new Set();
    for (const [index, issue] of details.entries()) {
      if (!issue) continue;
      for (const name of values(issue)) {
        const label = name === null ? empty : name;
        if (!label) continue;
        const value = name === null ? 'none' : `name:${name}`;
        choices.set(value, label);
        if (value === selected[field]) matching.add(keys[index]);
      }
    }
    options[field] = [...choices].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, 'en'));
    if (selected[field]) matches.push(matching);
  }
  return { options, keys: keys.filter(key => matches.every(group => group.has(key))) };
}

function jiraBreakdown(keys, decisions, host, includeInternal, links = {}) {
  const groups = { components: new Map(), priorities: new Map(), statuses: new Map() };
  const seen = new Set();
  const ticketKeys = { open: [], closed: [], internal: [], statusUnknown: [] };
  const bugKeys = { total: [], assigned: [], unassigned: [], assignmentUnknown: [] };
  let incomplete = false;
  let hasVerifiedIssues = false;
  for (const recordedKey of keys) {
    const decision = decisions.get(recordedKey);
    const key = decision?.jiraKey || recordedKey;
    const internal = includeInternal === undefined ? decision?.eligible === false : isInternalJiraIssue(decision);
    if (seen.has(key) || (includeInternal === false && internal)) continue;
    seen.add(key);
    if (!decision) {
      ticketKeys.statusUnknown.push(key);
      incomplete = true;
      continue;
    }
    hasVerifiedIssues = true;
    if (internal) {
      ticketKeys.internal.push(key);
      if (!includeInternal) continue;
    }
    const issue = decision.details;
    const isOpen = issue?.status === 'new' || issue?.status === 'indeterminate';
    if (isOpen) ticketKeys.open.push(key);
    else if (issue?.status === 'done') ticketKeys.closed.push(key);
    else {
      ticketKeys.statusUnknown.push(key);
      incomplete = true;
    }
    if (!issue) continue;
    if (!hasJiraFilterDetails(issue)) incomplete = true;
    const labels = {
      components: issue.components?.length === 0 ? ['No component'] : issue.components || [],
      priorities: issue.priority === null ? ['No priority'] : [issue.priority],
      statuses: [issue.statusName]
    };
    for (const [group, values] of Object.entries(labels)) {
      for (const label of new Set(values.filter(Boolean))) {
        if (!groups[group].has(label)) groups[group].set(label, []);
        groups[group].get(label).push(key);
      }
    }
    if (isOpen && issue.type?.toLowerCase() === 'bug') {
      bugKeys.total.push(key);
      if (issue.assignee === null) bugKeys.unassigned.push(key);
      else if (typeof issue.assignee === 'string' && issue.assignee.trim()) bugKeys.assigned.push(key);
      else {
        bugKeys.assignmentUnknown.push(key);
        incomplete = true;
      }
    } else if (!issue.type) incomplete = true;
  }
  const counts = groups => Object.fromEntries(Object.entries(groups).map(([key, members]) => [key, members.length]));
  return {
    ...Object.fromEntries(Object.entries(groups).map(([group, buckets]) => [group, [...buckets]
      .map(([label, members]) => ({ label, count: members.length, url: links.slice
        ? links.slice(group, label, members)
        : boundedJiraSearch(bugSearchUrl(host, members, { includeInternal })) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en'))])),
    unassigned: !hasVerifiedIssues && incomplete ? null : bugKeys.unassigned.length,
    unassignedUrl: boundedJiraSearch(bugSearchUrl(host, bugKeys.unassigned, { includeInternal })),
    tickets: {
      ...counts(ticketKeys),
      total: seen.size,
      openBugs: counts(bugKeys)
    },
    ticketLinks: links.tickets ?? jiraGroupLinks(host, { ...ticketKeys, ...bugKeys, openBugs: bugKeys.total, total: seen }),
    incomplete
  };
}

module.exports = { readJiraIssueGroups, jiraBreakdown, occurrenceFilters, jiraFilterFields, hasJiraFilterDetails, jiraTableFilters };

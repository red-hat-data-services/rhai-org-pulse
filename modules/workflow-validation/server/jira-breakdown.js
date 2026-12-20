const { bugSearchUrl } = require('./bug-tickets');
const { BUGS_INDEX } = require('./opensearch');

async function readJiraKeys(search, query, isClosed) {
  const keys = [];
  let after;
  do {
    if (isClosed()) throw new Error('Request closed');
    const result = await search(BUGS_INDEX, {
      size: 0,
      query,
      aggs: { keys: { composite: {
        size: 500,
        sources: [{ key: { terms: { field: 'bug_key' } } }],
        ...(after ? { after } : {})
      } } }
    });
    const page = result.aggregations?.keys;
    if (result.timed_out || result._shards?.failed || !Array.isArray(page?.buckets)) {
      throw new Error('Incomplete Jira issue keys');
    }
    if (!page.buckets.length) break;
    keys.push(...page.buckets.map(bucket => bucket.key.key));
    if (page.after_key && page.after_key.key === after?.key) throw new Error('Repeated Jira issue cursor');
    after = page.after_key;
  } while (after);
  return keys;
}

function jiraBreakdown(keys, decisions, host) {
  const groups = { components: new Map(), priorities: new Map(), statuses: new Map() };
  const unassigned = [];
  const seen = new Set();
  const tickets = {
    open: 0, closed: 0, internal: 0, statusUnknown: 0,
    openBugs: { total: 0, assigned: 0, assignmentUnknown: 0 }
  };
  let incomplete = false;
  let hasVerifiedIssues = false;
  for (const recordedKey of keys) {
    const decision = decisions.get(recordedKey);
    const key = decision?.jiraKey || recordedKey;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!decision) {
      tickets.statusUnknown++;
      incomplete = true;
      continue;
    }
    hasVerifiedIssues = true;
    if (!decision.eligible) {
      tickets.internal++;
      continue;
    }
    const issue = decision.details;
    const isOpen = issue?.status === 'new' || issue?.status === 'indeterminate';
    if (isOpen) tickets.open++;
    else if (issue?.status === 'done') tickets.closed++;
    else {
      tickets.statusUnknown++;
      incomplete = true;
    }
    if (!issue) continue;
    if (!Array.isArray(issue.components) || issue.priority === undefined || !issue.statusName) incomplete = true;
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
      tickets.openBugs.total++;
      if (issue.assignee === null) unassigned.push(key);
      else if (typeof issue.assignee === 'string' && issue.assignee.trim()) tickets.openBugs.assigned++;
      else {
        tickets.openBugs.assignmentUnknown++;
        incomplete = true;
      }
    } else if (!issue.type) incomplete = true;
  }
  return {
    ...Object.fromEntries(Object.entries(groups).map(([group, buckets]) => [group, [...buckets]
      .map(([label, members]) => ({ label, count: members.length, url: bugSearchUrl(host, members) }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'en'))])),
    unassigned: !hasVerifiedIssues && incomplete ? null : unassigned.length,
    unassignedUrl: bugSearchUrl(host, unassigned),
    tickets: {
      ...tickets,
      total: seen.size,
      openBugs: { ...tickets.openBugs, unassigned: unassigned.length }
    },
    incomplete
  };
}

module.exports = { readJiraKeys, jiraBreakdown };

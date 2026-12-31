const { hasJiraFilterDetails, jiraTableFilters } = require('./jira-breakdown');
const { jiraKey } = require('./open-priority-bugs');

const sources = ['all', 'both', 'jiraOnly', 'runsOnly'];
const creationTime = issue => {
  const timestamp = Date.parse(issue?.created);
  return Number.isFinite(timestamp) ? timestamp : Number.MIN_SAFE_INTEGER;
};

function combineJiraIssues({ jiraIssues, runIssues, searchMatches, requireRun, filters }) {
  const records = new Map();
  const originalKeys = new Map();
  const runKeys = new Set();
  const jiraKeys = new Set();
  for (const key of runIssues?.visibleKeys ?? []) {
    const canonical = runIssues.aliases.get(key) ?? jiraKey(key);
    if (!canonical) continue;
    if (!originalKeys.has(canonical)) originalKeys.set(canonical, []);
    originalKeys.get(canonical).push(key);
    runKeys.add(canonical);
    const decision = runIssues.decisions.get(key);
    if (decision?.details || !records.has(canonical)) records.set(canonical, decision);
  }
  for (const [key, decision] of jiraIssues ?? []) {
    const canonical = jiraKey(key);
    if (!canonical || (requireRun && !runKeys.has(canonical))) continue;
    jiraKeys.add(canonical);
    records.set(canonical, decision);
  }
  const q = typeof filters.q === 'string' ? filters.q.trim().toLowerCase() : '';
  const keys = [...records].filter(([key, record]) => !q || searchMatches?.has(key) || key.toLowerCase().includes(q)
    || [record?.details?.summary, ...(record?.details?.components ?? [])].some(value => value?.toLowerCase().includes(q)))
    .map(([key]) => key);
  const { options, keys: matches } = jiraTableFilters(keys, records, filters);
  matches.sort((a, b) => creationTime(records.get(b)?.details) - creationTime(records.get(a)?.details) || a.localeCompare(b, 'en', { numeric: true }));

  const groups = { all: matches, both: [], jiraOnly: [], runsOnly: [] };
  const sourceByKey = new Map();
  const incomplete = !jiraIssues || !runIssues;
  for (const key of matches) {
    const source = incomplete ? 'unclassified' : jiraKeys.has(key) ? (runKeys.has(key) ? 'both' : 'jiraOnly') : 'runsOnly';
    sourceByKey.set(key, source);
    if (source !== 'unclassified') groups[source].push(key);
  }
  const hasUnresolvedDetails = [...records.values()].some(decision => !hasJiraFilterDetails(decision?.details));
  return { groups, records, originalKeys, sourceByKey, options, incomplete, hasUnresolvedDetails };
}

module.exports = { combineJiraIssues, sources };

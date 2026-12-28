/** Project OpenSearch counters without treating missing telemetry as zero. */
const { RUNS_INDEX, TASKS_INDEX, readAll } = require('./opensearch');
const { bugSearchUrl, boundedJiraSearch, bugPreviews } = require('./bug-tickets');
const TASK_FIELDS = { tasks: 'tasks_total', passed: 'tasks_passed', failed: 'tasks_failed', skipped: 'tasks_skipped' };
const VERDICT_OUTCOMES = new Map([
  ['PASS', 'passed'], ['FAIL', 'failed'], ['SKIP', 'skipped'], ['SKIPPED', 'skipped'], ['ERROR', 'errors']
]);
const emptyWorkflowOutcomes = () => ({ passed: 0, failed: 0, skipped: 0, errors: 0, unknown: 0 });
const emptyExecutionCounts = () => ({ workflows: 0, workflowOutcomes: emptyWorkflowOutcomes(),
  tasks: 0, passed: 0, failed: 0, skipped: 0 });
const isCount = value => Number.isSafeInteger(value) && value >= 0;
const runKey = (suite, invocation) => JSON.stringify([suite, invocation]);
const skippedStatuses = ['SKIP', 'SKIPPED'];
const taskStatuses = ['PASS', 'FAIL', 'FAILED', ...skippedStatuses];
const taskAggregations = Object.fromEntries(Object.entries(TASK_FIELDS).flatMap(([key, field]) => [
  [key, { sum: { field } }], [`${key}_count`, { value_count: { field } }]
]));
const workflowVerdictAggregation = { terms: { field: 'verdict', size: 32 } };

/** Use task-index outcomes when an execution lacks a complete embedded list. */
async function readIndexedSkipped(executions, search, isClosed, onUnavailable) {
  const counts = new Map();
  const ids = [...new Set(executions.map(execution => execution.execution_id))];
  for (let offset = 0; offset < ids.length && !isClosed(); offset += 500) {
    const batch = ids.slice(offset, offset + 500);
    try {
      const response = await search(TASKS_INDEX, {
        size: 0,
        query: { terms: { execution_id: batch } },
        aggs: { executions: { terms: { field: 'execution_id', size: batch.length }, aggs: {
          known: { filter: { terms: { status: taskStatuses } } },
          skipped: { filter: { terms: { status: skippedStatuses } } }
        } } }
      });
      const buckets = response.aggregations?.executions?.buckets;
      if (response.timed_out || response._shards?.failed || !Array.isArray(buckets)) {
        onUnavailable();
        continue;
      }
      for (const bucket of buckets) {
        if (bucket.known?.doc_count === bucket.doc_count && isCount(bucket.skipped?.doc_count)) counts.set(bucket.key, bucket);
      }
    } catch { onUnavailable(); }
  }
  return counts;
}

/** Recover missing counts within a bounded batch of matching suite runs. */
async function recoverSkipped(rows, search, isClosed, onUnavailable = () => {}) {
  const legacyRows = rows.filter(row => row._skippedCoverage);
  if (!legacyRows.length) return rows;
  const counts = new Map();
  let executions;
  try {
    executions = await readAll(search, RUNS_INDEX, {
      query: { bool: { should: legacyRows.map(row => ({ bool: { filter: [
        { term: { telemetry_suite: row.suite } }, { term: { invocation_id: row.invocationId } }
      ] } })), minimum_should_match: 1, must_not: [{ exists: { field: 'tasks_skipped' } }] } },
      sort: [{ timestamp: 'asc' }, { execution_id: 'asc' }],
      _source: ['execution_id', 'telemetry_suite', 'invocation_id', 'tasks_total', 'tasks.status']
    }, isClosed);
  } catch {
    onUnavailable();
    return rows;
  }

  function addCount(execution, skipped) {
    const key = runKey(execution.telemetry_suite, execution.invocation_id);
    const count = counts.get(key) || { executions: 0, skipped: 0 };
    count.executions += 1;
    count.skipped += skipped;
    counts.set(key, count);
  }
  const pending = [];
  for (const execution of executions) {
    const tasks = execution.tasks ?? [];
    if (Array.isArray(tasks) && tasks.length === execution.tasks_total && tasks.every(task => taskStatuses.includes(task?.status))) {
      addCount(execution, tasks.filter(task => skippedStatuses.includes(task.status)).length);
    } else if (typeof execution.execution_id === 'string' && execution.execution_id && isCount(execution.tasks_total)) {
      pending.push(execution);
    }
  }
  const indexed = await readIndexedSkipped(pending, search, isClosed, onUnavailable);
  for (const execution of pending) {
    const bucket = indexed.get(execution.execution_id);
    if (bucket?.doc_count === execution.tasks_total) addCount(execution, bucket.skipped.doc_count);
  }
  return rows.map(row => {
    const coverage = row._skippedCoverage;
    const legacy = counts.get(runKey(row.suite, row.invocationId));
    return coverage && legacy?.executions === coverage.missing ? { ...row, skipped: coverage.recorded + legacy.skipped } : row;
  });
}

function workflowOutcomes(bucket) {
  const verdicts = bucket.workflow_verdicts;
  if (!isCount(bucket.doc_count) || !Array.isArray(verdicts?.buckets)
    || verdicts.sum_other_doc_count || verdicts.doc_count_error_upper_bound) return null;
  const counts = emptyWorkflowOutcomes();
  let counted = 0;
  for (const { key, doc_count: count } of verdicts.buckets) {
    if (typeof key !== 'string' || !isCount(count)) return null;
    const outcome = VERDICT_OUTCOMES.get(key.trim().toUpperCase()) || 'unknown';
    counts[outcome] += count;
    counted += count;
  }
  if (counted > bucket.doc_count) return null;
  counts.unknown += bucket.doc_count - counted;
  return counts;
}

function groupCounts(bucket) {
  const counts = {
    workflows: bucket.doc_count,
    workflowOutcomes: workflowOutcomes(bucket),
    ...Object.fromEntries(Object.keys(TASK_FIELDS).map(key => [key,
      bucket[`${key}_count`]?.value === bucket.doc_count && isCount(bucket[key]?.value) ? bucket[key].value : null
    ]))
  };
  const recorded = bucket.skipped_count?.value;
  if (isCount(recorded) && recorded < bucket.doc_count && isCount(bucket.skipped?.value)) {
    counts._skippedCoverage = { missing: bucket.doc_count - recorded, recorded: bucket.skipped.value };
  }
  return counts;
}

function sumWorkflowOutcomes(rows) {
  const totals = emptyWorkflowOutcomes();
  const outcomes = Object.keys(totals);
  for (const row of rows) {
    if (!row.workflowOutcomes) return null;
    for (const key of outcomes) totals[key] += row.workflowOutcomes[key];
  }
  return totals;
}

/** Count missing results from verified suite coverage and track runs with unknown coverage. */
function summarizeWorkflowCoverage(rows) {
  let planned = 0;
  let recorded = 0;
  let missing = 0;
  let unavailableRuns = 0;
  let verifiedRuns = 0;
  let suiteRuns = 0;
  for (const row of rows) {
    if (row.suiteRun === false) continue;
    if (row.suiteRun === true) suiteRuns += 1;
    if (row.suiteRun === true && isCount(row.workflowsExpected) && isCount(row.workflowsRan)
      && Array.isArray(row.workflowsMissing) && row.workflowsExpected === row.workflowsRan + row.workflowsMissing.length) {
      planned += row.workflowsExpected;
      recorded += row.workflowsRan;
      missing += row.workflowsMissing.length;
      verifiedRuns += 1;
    } else {
      unavailableRuns += 1;
    }
  }
  const unavailable = unavailableRuns > 0 && verifiedRuns === 0;
  return { planned: unavailable ? null : planned, recorded: unavailable ? null : recorded,
    missing: unavailable ? null : missing, suiteRuns, verifiedRuns, unavailableRuns };
}

function summarizeBugOccurrences(rows, incomplete) {
  const counts = { total: 0, opened: 0, existing: 0, unknown: 0 };
  for (const row of rows) {
    const total = row._bugKeys?.length ?? 0;
    const { opened = 0, existing = 0 } = row._bugOccurrences ?? {};
    counts.total += total;
    counts.opened += opened;
    counts.existing += existing;
    counts.unknown += total - opened - existing;
  }
  return incomplete && counts.total === 0 ? null : counts;
}

function summarizeBugPreviews(rows, jiraHost) {
  if (!rows.some(row => row._bugGroups) || rows.some(row => row._bugKeys?.length && !row._bugGroups)) return {};
  const groups = Object.fromEntries(['opened', 'existing', 'unknown'].map(outcome =>
    [outcome, rows.flatMap(row => row._bugGroups?.[outcome] || [])]));
  return bugPreviews(jiraHost, groups, { summary: true });
}

/** Sum occurrences across runs and keep a distinct set of issue keys for Jira. */
function summarizeRuns(rows, jiraHost, bugsIncomplete) {
  const sum = key => rows.every(row => isCount(row[key])) ? rows.reduce((total, row) => total + row[key], 0) : null;
  const keys = [...new Set(rows.flatMap(row => row._bugKeys || []))].sort();
  const search = boundedJiraSearch(bugSearchUrl(jiraHost, keys, { summary: true }));
  const bugUrl = typeof search === 'string' ? search : search?.url;
  const bugJql = search?.jql;
  const previews = summarizeBugPreviews(rows, jiraHost);
  return { suiteRuns: rows.length, workflows: sum('workflows'), workflowOutcomes: sumWorkflowOutcomes(rows),
    workflowCoverage: summarizeWorkflowCoverage(rows),
    ...Object.fromEntries(Object.keys(TASK_FIELDS).map(key => [key, sum(key)])),
    bugs: bugsIncomplete && !keys.length ? null : keys.length,
    bugOccurrences: summarizeBugOccurrences(rows, bugsIncomplete),
    ...(Object.keys(previews).length ? { bugPreviews: previews } : {}),
    ...(bugsIncomplete ? { bugsIncomplete: true } : {}), ...(bugUrl ? { bugUrl } : {}), ...(bugJql ? { bugJql } : {}) };
}

module.exports = { taskAggregations, workflowVerdictAggregation, recoverSkipped, groupCounts, emptyExecutionCounts, summarizeRuns };

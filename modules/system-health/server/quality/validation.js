const SCORECARD_DIMENSIONS = [
  'Unit Tests',
  'Integration/E2E',
  'Build Integration',
  'Image Testing',
  'Coverage Tracking',
  'CI/CD Automation',
  'Static Analysis',
  'Agent Rules'
];

const VALID_SEVERITIES = ['HIGH', 'MEDIUM', 'LOW'];
const VALID_TIERS = ['upstream', 'midstream', 'downstream'];

function validateQualityReport(body) {
  const errors = [];

  if (!body || typeof body !== 'object') {
    return { valid: false, errors: ['Request body must be an object'] };
  }

  if (typeof body.repository !== 'string' || !body.repository.includes('/')) {
    errors.push('repository must be a string in owner/repo format');
  }

  if (typeof body.overallScore !== 'number' || body.overallScore < 0 || body.overallScore > 10) {
    errors.push('overallScore must be a number between 0 and 10');
  }

  if (!Array.isArray(body.scorecard)) {
    errors.push('scorecard must be an array of dimension objects');
  } else {
    for (const item of body.scorecard) {
      if (!item || typeof item !== 'object') {
        errors.push('Each scorecard entry must be an object');
        continue;
      }
      if (typeof item.dimension !== 'string') {
        errors.push('scorecard entry missing dimension name');
      }
      if (typeof item.score !== 'number' || item.score < 0 || item.score > 10) {
        errors.push('scorecard entry "' + (item.dimension || '?') + '" score must be 0-10');
      }
      if (typeof item.status !== 'string') {
        errors.push('scorecard entry "' + (item.dimension || '?') + '" must have a status string');
      }
    }
  }

  if (typeof body.assessedAt !== 'string' || isNaN(Date.parse(body.assessedAt))) {
    errors.push('assessedAt must be a valid ISO 8601 date string');
  }

  if (body.criticalGaps !== undefined) {
    if (!Array.isArray(body.criticalGaps)) {
      errors.push('criticalGaps must be an array');
    } else {
      for (const gap of body.criticalGaps) {
        if (!gap || typeof gap !== 'object' || typeof gap.title !== 'string') {
          errors.push('Each criticalGap must have a title string');
        }
      }
    }
  }

  if (body.quickWins !== undefined) {
    if (!Array.isArray(body.quickWins)) {
      errors.push('quickWins must be an array');
    } else {
      for (const win of body.quickWins) {
        if (!win || typeof win !== 'object' || typeof win.title !== 'string') {
          errors.push('Each quickWin must have a title string');
        }
      }
    }
  }

  if (body.tier !== undefined && typeof body.tier === 'string' && !VALID_TIERS.includes(body.tier)) {
    errors.push('tier must be one of: ' + VALID_TIERS.join(', '));
  }

  if (body.githubUrl !== undefined && typeof body.githubUrl !== 'string') {
    errors.push('githubUrl must be a string');
  }

  if (body.reportHtml !== undefined && typeof body.reportHtml !== 'string') {
    errors.push('reportHtml must be a string');
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const data = {
    repository: body.repository,
    overallScore: Math.round(body.overallScore * 10) / 10,
    scorecard: body.scorecard.map(function(item) {
      return {
        dimension: item.dimension,
        score: Math.round(item.score * 10) / 10,
        status: item.status
      };
    }),
    criticalGaps: (body.criticalGaps || []).map(function(gap) {
      return {
        title: gap.title,
        impact: gap.impact || '',
        severity: VALID_SEVERITIES.includes(gap.severity) ? gap.severity : 'MEDIUM',
        effort: gap.effort || ''
      };
    }),
    quickWins: (body.quickWins || []).map(function(win) {
      return {
        title: win.title,
        effort: win.effort || '',
        impact: win.impact || ''
      };
    }),
    tier: body.tier || null,
    component: body.component || null,
    team: body.team || null,
    githubUrl: body.githubUrl || null,
    assessedAt: body.assessedAt
  };

  return { valid: true, data };
}

/** @type {readonly string[]} */
const NIGHTLY_COMPONENT_STATES = Object.freeze([
  'ready',
  'failed',
  'blocked',
  'unknown',
  'not_run',
  'not_applicable'
]);

const NIGHTLY_VERDICTS = ['candidate', 'in_progress', 'rejected'];

/**
 * @param {unknown} gates
 * @param {string} runLabel
 * @returns {string|null}
 */
function validateNightlyRunGates(gates, runLabel) {
  if (gates === undefined) {
    return null;
  }
  if (!Array.isArray(gates)) {
    return `${runLabel}.gates must be an array when present`;
  }
  for (let gateIndex = 0; gateIndex < gates.length; gateIndex += 1) {
    const gate = gates[gateIndex];
    const gateLabel = `${runLabel}.gates[${gateIndex}]`;
    if (!gate || typeof gate !== 'object' || Array.isArray(gate)) {
      return `${gateLabel} must be an object`;
    }
    if (typeof gate.id !== 'string' || gate.id.length === 0) {
      return `${gateLabel} must have a non-empty id string`;
    }
    if (gate.state !== undefined) {
      if (typeof gate.state !== 'string' || !NIGHTLY_COMPONENT_STATES.includes(gate.state)) {
        return `${gateLabel}.state must be one of: ${NIGHTLY_COMPONENT_STATES.join(', ')}`;
      }
    }
  }
  return null;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isName = (value) => typeof value === 'string' && value.length > 0;
const isNameList = (value) => Array.isArray(value) && value.every(isName);
const isCount = (value) => Number.isInteger(value) && value >= 0;
const isTextOrMissing = (value) => value === undefined || value === null || typeof value === 'string';
// Keys become links to Jira, so only real issue keys are accepted.
const isIssueKeyList = (value) =>
  Array.isArray(value) && value.every((key) => typeof key === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(key));

/**
 * `run.quality_gates[]`: results of the gates that ran for the same nightly build (RHAI-59062).
 *
 * @param {unknown} qualityGates
 * @param {string} runLabel
 * @returns {string|null}
 */
function validateNightlyQualityGates(qualityGates, runLabel) {
  if (qualityGates === undefined) {
    return null;
  }
  if (!Array.isArray(qualityGates)) {
    return `${runLabel}.quality_gates must be an array when present`;
  }
  const seen = new Set();
  for (let gateIndex = 0; gateIndex < qualityGates.length; gateIndex += 1) {
    const entry = qualityGates[gateIndex];
    const label = `${runLabel}.quality_gates[${gateIndex}]`;
    if (!isObject(entry) || !isName(entry.gate)) {
      return `${label} must be an object with a non-empty gate string`;
    }
    if (seen.has(entry.gate)) {
      return `${runLabel}.quality_gates has duplicate gate ${entry.gate}`;
    }
    seen.add(entry.gate);
    if (entry.running !== undefined && typeof entry.running !== 'boolean') {
      return `${label}.running must be a boolean when present`;
    }
    for (const field of ['reason', 'result', 'build_url']) {
      if (!isTextOrMissing(entry[field])) {
        return `${label}.${field} must be a string or null when present`;
      }
    }
    if (!isCount(entry.build_number)) {
      return `${label}.build_number must be a non-negative integer`;
    }
    if (entry.attempts !== undefined && !(Array.isArray(entry.attempts) && entry.attempts.every(isObject))) {
      return `${label}.attempts must be an array of objects when present`;
    }
    // The page shows the results of the attempt whose number is the entry's own.
    if ((entry.attempts || []).some((attempt) => !isCount(attempt.build_number))) {
      return `${label}.attempts[].build_number must be a non-negative integer`;
    }
    for (const field of ['result', 'build_url']) {
      if ((entry.attempts || []).some((attempt) => !isTextOrMissing(attempt[field]))) {
        return `${label}.attempts[].${field} must be a string or null when present`;
      }
    }
    if (!Array.isArray(entry.components)) {
      return `${label}.components must be an array`;
    }
    for (let compIndex = 0; compIndex < entry.components.length; compIndex += 1) {
      const component = entry.components[compIndex];
      const compLabel = `${label}.components[${compIndex}]`;
      if (!isObject(component) || !isName(component.name)) {
        return `${compLabel} must be an object with a non-empty name string`;
      }
      for (const field of ['passed', 'failed', 'skipped']) {
        if (!isCount(component[field])) {
          return `${compLabel}.${field} must be a non-negative integer`;
        }
      }
      if (component.known_issues !== undefined && !isIssueKeyList(component.known_issues)) {
        return `${compLabel}.known_issues must be an array of Jira issue keys when present`;
      }
    }
  }
  return null;
}

/**
 * `run.payload`: the verdict of a nightly build (RHAI-59062).
 *
 * @param {unknown} verdict
 * @param {string} runLabel
 * @returns {string|null}
 */
function validateNightlyVerdict(verdict, runLabel) {
  if (verdict === undefined) {
    return null;
  }
  const label = `${runLabel}.payload`;
  if (!isObject(verdict)) {
    return `${label} must be an object when present`;
  }
  if (!NIGHTLY_VERDICTS.includes(verdict.verdict)) {
    return `${label}.verdict must be one of: ${NIGHTLY_VERDICTS.join(', ')}`;
  }
  for (const field of ['required_gates', 'waiting']) {
    if (!isNameList(verdict[field])) {
      return `${label}.${field} must be an array of gate names`;
    }
  }
  const validBlocking = (entry) =>
    isObject(entry) && isName(entry.gate) && isTextOrMissing(entry.reason) && isNameList(entry.components);
  if (!Array.isArray(verdict.blocking) || !verdict.blocking.every(validBlocking)) {
    return `${label}.blocking must be an array of { gate, reason, components }`;
  }
  const validKnown = (entry) =>
    isObject(entry) && isName(entry.gate) && isName(entry.component) && isIssueKeyList(entry.issues);
  if (!Array.isArray(verdict.known_failures) || !verdict.known_failures.every(validKnown)) {
    return `${label}.known_failures must be an array of { gate, component, issues }`;
  }
  return null;
}

/**
 * @param {unknown} payload
 * @returns {string|null} error message or null when valid
 */
function validateNightlyHealthPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'nightly_health must be an object';
  }
  if (
    typeof payload.schema_version !== 'number' ||
    !Number.isInteger(payload.schema_version) ||
    payload.schema_version !== 1
  ) {
    return 'nightly_health.schema_version must be 1';
  }
  if (!Array.isArray(payload.days)) {
    return 'nightly_health.days must be an array';
  }
  if (payload.jenkins_jobs !== undefined) {
    if (!Array.isArray(payload.jenkins_jobs)) {
      return 'nightly_health.jenkins_jobs must be an array when present';
    }
    for (let jobIndex = 0; jobIndex < payload.jenkins_jobs.length; jobIndex += 1) {
      const job = payload.jenkins_jobs[jobIndex];
      const jobLabel = `nightly_health.jenkins_jobs[${jobIndex}]`;
      if (!job || typeof job !== 'object' || Array.isArray(job)) {
        return `${jobLabel} must be an object`;
      }
      if (typeof job.stream_key !== 'string' || job.stream_key.length === 0) {
        return `${jobLabel} must have a non-empty stream_key string`;
      }
      if (job.label !== undefined && typeof job.label !== 'string') {
        return `${jobLabel}.label must be a string when present`;
      }
      if (job.jenkins_job !== undefined && typeof job.jenkins_job !== 'string') {
        return `${jobLabel}.jenkins_job must be a string when present`;
      }
    }
  }
  const seenDayKeys = new Set();
  for (let dayIndex = 0; dayIndex < payload.days.length; dayIndex += 1) {
    const day = payload.days[dayIndex];
    const dayLabel = `nightly_health.days[${dayIndex}]`;
    if (!day || typeof day !== 'object' || Array.isArray(day)) {
      return `${dayLabel} must be an object`;
    }
    if (typeof day.date !== 'string' || day.date.length === 0) {
      return `${dayLabel} must have a non-empty date string`;
    }
    const streamKey =
      typeof day.stream_key === 'string' && day.stream_key.length > 0 ? day.stream_key : 'default';
    const dayKey = `${streamKey}\0${day.date}`;
    if (seenDayKeys.has(dayKey)) {
      return `${dayLabel} has duplicate stream_key ${streamKey} and date ${day.date}`;
    }
    seenDayKeys.add(dayKey);
    if (!Array.isArray(day.runs)) {
      return `${dayLabel} must have a runs array`;
    }

    const runIds = new Set();
    for (let runIndex = 0; runIndex < day.runs.length; runIndex += 1) {
      const run = day.runs[runIndex];
      const runLabel = `${dayLabel}.runs[${runIndex}]`;
      if (!run || typeof run !== 'object' || Array.isArray(run)) {
        return `${runLabel} must be an object`;
      }
      if (typeof run.run_id !== 'string' || run.run_id.length === 0) {
        return `${runLabel} must have a non-empty run_id string`;
      }
      if (runIds.has(run.run_id)) {
        return `${dayLabel} has duplicate run_id ${run.run_id}`;
      }
      runIds.add(run.run_id);

      const gatesError = validateNightlyRunGates(run.gates, runLabel);
      if (gatesError) {
        return gatesError;
      }

      if (!Array.isArray(run.components)) {
        return `${runLabel}.components must be an array`;
      }
      for (let compIndex = 0; compIndex < run.components.length; compIndex += 1) {
        const component = run.components[compIndex];
        const compLabel = `${runLabel}.components[${compIndex}]`;
        if (!component || typeof component !== 'object' || Array.isArray(component)) {
          return `${compLabel} must be an object`;
        }
        const componentId = component.id;
        if (typeof componentId !== 'string' || componentId.length === 0) {
          return `${compLabel} must have a non-empty id string`;
        }
        if (typeof component.state !== 'string' || !NIGHTLY_COMPONENT_STATES.includes(component.state)) {
          return `${compLabel}.state must be one of: ${NIGHTLY_COMPONENT_STATES.join(', ')}`;
        }
      }
    }

    if (day.runs.length > 0) {
      if (typeof day.latest_run_id !== 'string' || day.latest_run_id.length === 0) {
        return `${dayLabel} must include latest_run_id when runs is non-empty`;
      }
      if (!runIds.has(day.latest_run_id)) {
        return `${dayLabel}.latest_run_id must reference a run in runs`;
      }
    }
  }
  return null;
}

/**
 * Removes malformed gate results from a payload that passed `validateNightlyHealthPayload`.
 * They are an optional addition to the BVT data, so a bad one must not stop the upload. A run
 * loses both `quality_gates` and `payload`: the verdict is based on the gates.
 *
 * @param {object} payload not modified
 * @returns {{ payload: object, warnings: string[] }} one warning per run that lost its fields
 */
function stripInvalidGateResults(payload) {
  const warnings = [];
  const cleanRun = (run, runLabel) => {
    const error =
      validateNightlyQualityGates(run.quality_gates, runLabel) || validateNightlyVerdict(run.payload, runLabel);
    if (!error) {
      return run;
    }
    warnings.push(`Run ${run.run_id} was stored without quality_gates and payload: ${error}`);
    const cleaned = { ...run };
    delete cleaned.quality_gates;
    delete cleaned.payload;
    return cleaned;
  };
  const days = payload.days.map((day, dayIndex) => ({
    ...day,
    runs: day.runs.map((run, runIndex) => cleanRun(run, `nightly_health.days[${dayIndex}].runs[${runIndex}]`))
  }));
  return { payload: { ...payload, days }, warnings };
}

module.exports = {
  validateQualityReport,
  validateNightlyHealthPayload,
  stripInvalidGateResults,
  NIGHTLY_COMPONENT_STATES,
  SCORECARD_DIMENSIONS,
  VALID_TIERS
};

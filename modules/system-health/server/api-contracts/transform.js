/**
 * Pure transforms for the API-contract dashboard.
 *
 * GitHub Actions run/job conclusions are authoritative; report.json payloads
 * fill in contract IDs, breaking findings and validation notes.
 *
 * Report semantics (see red-hat-data-services/api-contract-tests):
 * - `baselines[].findings` are compatibility findings against a baseline.
 *   OpenAPI/CRD findings carry `level`; manifest findings carry `severity`.
 *   Only unsuppressed `severity: error` findings are breaking.
 * - `baselines[].associated_candidate_findings` duplicate top-level
 *   `candidate_findings` and are intentionally ignored.
 * - `candidate.validation_findings` and `baselines[].validation_findings` are
 *   schema-quality notes. They are counted but never treated as failures.
 */

const MAX_FINDINGS = 25;
const MAX_FINDING_TEXT = 600;
const MAX_HISTORY = 12;

const CONTRACT_KIND_ORDER = ['openapi', 'crd', 'manifest', 'consumer'];
const BREAKING_CONCLUSIONS = ['failure', 'timed_out', 'startup_failure'];
const NEUTRAL_CONCLUSIONS = ['neutral', 'skipped', 'cancelled', 'stale'];
const PENDING_CONCLUSIONS = ['action_required'];

function isContractWorkflow(workflow) {
  const path = String(workflow?.path || '').toLowerCase();
  const name = String(workflow?.name || '').toLowerCase();
  const haystack = `${path} ${name}`;
  if (!haystack.includes('contract')) return false;
  if (haystack.includes('baseline update') || haystack.includes('baseline-update')) return false;
  return true;
}

/**
 * Confirm a candidate workflow actually invokes the shared contract harness.
 * Name/path matching alone catches unrelated "contract" gates such as
 * deploy-contract checks; the workflow body is the source of truth.
 */
function isOnboardedWorkflowContent(content) {
  const text = String(content || '');
  if (!text) return false;
  return text.includes('api-contract-tests') ||
    text.includes('odh-ct-bff-consumer') ||
    text.includes('contract-tests');
}

function runOutcome(run) {
  if (!run) return 'no-runs';
  if (run.status !== 'completed') return 'pending';
  const conclusion = String(run.conclusion || '').toLowerCase();
  if (conclusion === 'success') return 'pass';
  if (BREAKING_CONCLUSIONS.includes(conclusion)) return 'fail';
  if (PENDING_CONCLUSIONS.includes(conclusion)) return 'pending';
  if (NEUTRAL_CONCLUSIONS.includes(conclusion)) return 'neutral';
  return 'neutral';
}

function workflowStatus(workflow) {
  if (workflow?.state && workflow.state !== 'active') return 'disabled';
  if (!workflow?.latestRun && !workflow?.latestResult) return 'no-runs';
  if (!workflow.latestResult) return 'pending';
  return runOutcome(workflow.latestResult);
}

function repoStatus(workflows) {
  if (!Array.isArray(workflows) || workflows.length === 0) return 'no-runs';
  const statuses = workflows.map((workflow) => {
    if (workflow?.state && workflow.state !== 'active') return 'disabled';
    return workflow.status || workflowStatus(workflow);
  });
  if (statuses.includes('fail') || statuses.includes('disabled')) return 'fail';
  if (statuses.includes('pending')) return 'pending';
  if (statuses.every((status) => status === 'no-runs')) return 'no-runs';
  if (statuses.every((status) => status === 'no-runs' || status === 'neutral')) return 'neutral';
  return 'pass';
}

function statusFromReport(report) {
  const status = String(report?.status || '').toLowerCase();
  // `new` means the API does not exist at the baseline yet, so there is
  // nothing to compare. The job succeeded; do not turn that into pending.
  if (status === 'compatible' || status === 'new') return 'pass';
  if (['breaking', 'incompatible', 'fail', 'failed', 'error', 'invalid'].includes(status)) return 'fail';
  return 'pending';
}

function jobKind(name) {
  const text = String(name || '').toLowerCase();
  if (text.includes('coverage')) return 'coverage';
  if (text.includes('crd')) return 'crd';
  if (text.includes('manifest')) return 'manifest';
  if (text.includes('consumer') || text.includes('upstream main') || text.includes('bff') ||
      text.includes('reliance')) return 'consumer';
  if (text.includes('contract') || text.includes('openapi')) return 'openapi';
  return 'other';
}

function checkIdFromJobName(name) {
  const match = String(name || '').match(/\(([^)]+)\)/);
  if (match) return match[1].trim();
  return String(name || '').split(' / ')[0].trim() || 'check';
}

function clipText(text) {
  const value = String(text || '').trim();
  if (value.length <= MAX_FINDING_TEXT) return value;
  return `${value.slice(0, MAX_FINDING_TEXT - 1)}…`;
}

function isWarningFinding(finding) {
  const severity = String(finding?.severity || '').toLowerCase();
  return severity === 'warn' || severity === 'warning';
}

function toFinding(finding, baselineRef) {
  return {
    id: finding?.id || 'finding',
    text: clipText(finding?.text),
    comment: finding?.comment ? clipText(finding.comment) : null,
    level: finding?.level ?? null,
    severity: finding?.severity || null,
    section: finding?.section || finding?.path || null,
    operation: finding?.operation || null,
    operationId: finding?.operationId || null,
    path: finding?.path || null,
    baseline: baselineRef || null
  };
}

function contractIdFromArtifactName(name) {
  const value = String(name || '');
  if (value.startsWith('contract-report-')) return value.slice('contract-report-'.length) || null;
  if (value.startsWith('manifest-contract-report-')) {
    const scenario = value.slice('manifest-contract-report-'.length);
    return scenario && scenario !== 'all' ? scenario : null;
  }
  return null;
}

function reportKind(raw, artifactName) {
  if (raw?.crd_glob) return 'crd';
  if (raw?.manifest_set || raw?.scenarios || raw?.candidate?.scenarios) return 'manifest';
  if (raw?.contract_id || raw?.contract_set) return 'openapi';
  const name = String(artifactName || '');
  if (name.startsWith('crd-contract-report')) return 'crd';
  if (name.startsWith('manifest-contract-report')) return 'manifest';
  return 'openapi';
}

function summarizeReport(raw, artifact) {
  if (!raw || typeof raw !== 'object') return null;

  const artifactName = artifact?.name || null;
  const baselines = Array.isArray(raw.baselines) ? raw.baselines : [];
  const findings = [];
  let warningCount = 0;

  const collect = (candidate, baselineRef) => {
    if (!candidate || candidate.suppressed) return;
    if (isWarningFinding(candidate)) {
      warningCount += 1;
      return;
    }
    findings.push(toFinding(candidate, baselineRef));
  };

  for (const baseline of baselines) {
    const ref = baseline.sha || baseline.ref || null;
    for (const finding of Array.isArray(baseline.findings) ? baseline.findings : []) {
      collect(finding, ref);
    }
  }
  // Manifest checks validate the candidate once and attach the result to
  // every baseline; the top-level list is the non-duplicated copy.
  for (const finding of Array.isArray(raw.candidate_findings) ? raw.candidate_findings : []) {
    collect(finding, null);
  }

  const validationFindings =
    (Array.isArray(raw.candidate?.validation_findings) ? raw.candidate.validation_findings.length : 0) +
    baselines.reduce((sum, baseline) => {
      return sum + (Array.isArray(baseline.validation_findings) ? baseline.validation_findings.length : 0);
    }, 0);

  const errors = [
    ...(Array.isArray(raw.errors) ? raw.errors : []),
    ...baselines.flatMap((baseline) => (Array.isArray(baseline.errors) ? baseline.errors : []))
  ].map(clipText);

  const kind = reportKind(raw, artifactName);
  const artifactContractId = contractIdFromArtifactName(artifactName);
  const contractId = raw.contract_id || raw.manifest_set || raw.crd_glob || artifactContractId || null;

  return {
    artifact: artifactName,
    artifactId: artifact?.id || null,
    artifactSize: artifact?.size_in_bytes || null,
    contractId,
    scenarioId: kind === 'manifest' ? artifactContractId : null,
    kind,
    status: raw.status || 'unknown',
    outcome: statusFromReport(raw),
    mode: raw.mode || null,
    findingsCount: findings.length,
    findings: findings.slice(0, MAX_FINDINGS),
    findingsTruncated: findings.length > MAX_FINDINGS,
    warningCount,
    validationFindings,
    errors,
    matchPath: raw.policy?.match_path || null,
    crdGlob: raw.crd_glob || null,
    manifestSet: raw.manifest_set || null,
    baselines: baselines.map((baseline) => {
      const baselineFindings = Array.isArray(baseline.findings) ? baseline.findings : [];
      const active = baselineFindings.filter((finding) => !finding.suppressed);
      return {
        ref: baseline.ref || null,
        sha: baseline.sha || null,
        source: baseline.source || null,
        status: baseline.status || null,
        compatible: baseline.compatible ?? null,
        findingsCount: active.filter((finding) => !isWarningFinding(finding)).length,
        warningsCount: active.filter(isWarningFinding).length,
        validationFindings: Array.isArray(baseline.validation_findings)
          ? baseline.validation_findings.length
          : 0
      };
    })
  };
}

function checkOutcome(check) {
  if (!check) return 'no-runs';
  if (check.status !== 'completed') return 'pending';
  const conclusion = String(check.conclusion || '').toLowerCase();
  if (NEUTRAL_CONCLUSIONS.includes(conclusion)) return 'neutral';
  if (PENDING_CONCLUSIONS.includes(conclusion)) return 'pending';
  if (conclusion !== 'success') return 'fail';
  if (check.report) return check.report.outcome;
  return 'pass';
}

function buildChecks(jobs, reports) {
  const checks = (Array.isArray(jobs) ? jobs : []).map((job) => ({
    id: checkIdFromJobName(job.name),
    name: job.name,
    kind: jobKind(job.name),
    status: job.status || null,
    conclusion: job.conclusion || null,
    startedAt: job.started_at || null,
    completedAt: job.completed_at || null,
    url: job.html_url || null,
    report: null
  }));

  // Resolve explicit IDs before considering any fallbacks. Substring or
  // order-based matches can attach a finding to an unrelated matrix job.
  const matches = reports.map((report) => {
    const id = report.scenarioId || report.contractId;
    const candidates = id ? checks.filter((check) => check.kind === report.kind && check.id === id) : [];
    return candidates.length === 1 ? candidates[0] : null;
  });
  const unmatched = reports.filter((report, index) => {
    const target = matches[index];
    if (!target || matches.indexOf(target) !== matches.lastIndexOf(target)) return true;
    target.report = report;
    return false;
  });
  const reportOnlyChecks = [];
  for (const kind of new Set(unmatched.map((report) => report.kind))) {
    const kindReports = unmatched.filter((report) => report.kind === kind);
    const kindJobs = checks.filter((check) => check.kind === kind);
    if (kindJobs.length) {
      const remainingJobs = kindJobs.filter((check) => !check.report);
      // A lone generic job of the same kind may not include an ID (e.g.
      // a provider reporting a CRD glob). Do not guess among multiple jobs
      // or contradict an explicit OpenAPI/manifest matrix ID.
      if (remainingJobs.length === 1 && kindReports.length === 1) {
        const [check] = remainingJobs;
        const [report] = kindReports;
        const hasExplicitId = /\([^)]+\)/.test(check.name);
        if (!hasExplicitId || (kind !== 'openapi' && !report.scenarioId)) {
          check.report = report;
        }
      }
      // Ambiguous reports remain visible in workflow.reports. Counting
      // them as extra checks would double-count the actual GitHub jobs.
      continue;
    }

    for (const report of kindReports) {
      reportOnlyChecks.push({
        id: report.contractId || report.artifact || report.kind,
        name: report.contractId || report.artifact || `${report.kind} contract`,
        kind: report.kind,
        status: report.outcome === 'pending' ? null : 'completed',
        conclusion: report.outcome === 'pass' ? 'success' : report.outcome === 'fail' ? 'failure' : null,
        startedAt: null,
        completedAt: null,
        url: null,
        report
      });
    }
  }

  return [...checks, ...reportOnlyChecks];
}

function trimRun(run, repoSlug) {
  if (!run) return null;
  const pullRequest = Array.isArray(run.pull_requests) ? run.pull_requests[0] : null;
  const prNumber = pullRequest?.number ?? null;
  const prUrl = pullRequest?.html_url ||
    (prNumber && repoSlug ? `https://github.com/${repoSlug}/pull/${prNumber}` : null);

  return {
    id: run.id,
    number: run.run_number ?? null,
    attempt: run.run_attempt ?? null,
    status: run.status || null,
    conclusion: run.conclusion || null,
    outcome: runOutcome(run),
    createdAt: run.created_at || null,
    updatedAt: run.updated_at || null,
    event: run.event || null,
    branch: run.head_branch || null,
    sha: run.head_sha || null,
    title: run.display_title || null,
    url: run.html_url || null,
    actor: run.actor?.login || null,
    prNumber,
    prUrl
  };
}

function sortRunsNewestFirst(runs) {
  return [...(Array.isArray(runs) ? runs : [])]
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}

function buildWorkflowSnapshot(workflow, options, repoSlug) {
  const runs = sortRunsNewestFirst(options?.runs);
  const latestRun = runs[0] || null;
  const latestResult = runs.find((run) => run.status === 'completed') || null;
  const reports = Array.isArray(options?.reports) ? options.reports : [];
  const jobs = Array.isArray(options?.jobs) ? options.jobs : [];

  return {
    id: workflow.id,
    name: workflow.name,
    path: workflow.path,
    state: workflow.state || 'active',
    url: workflow.html_url || (repoSlug ? `https://github.com/${repoSlug}/blob/main/${workflow.path}` : null),
    status: workflowStatus({ state: workflow.state, latestRun, latestResult }),
    latestRun: trimRun(latestRun, repoSlug),
    latestResult: trimRun(latestResult, repoSlug),
    checks: buildChecks(jobs, reports),
    reports,
    artifacts: (Array.isArray(options?.artifacts) ? options.artifacts : []).map((artifact) => ({
      id: artifact.id,
      name: artifact.name,
      size: artifact.size_in_bytes || null,
      expired: Boolean(artifact.expired)
    })),
    history: runs.slice(0, MAX_HISTORY).map((run) => {
      const trimmed = trimRun(run, repoSlug);
      return {
        id: trimmed.id,
        number: trimmed.number,
        conclusion: trimmed.conclusion,
        outcome: trimmed.outcome,
        createdAt: trimmed.createdAt,
        url: trimmed.url,
        branch: trimmed.branch,
        prNumber: trimmed.prNumber,
        prUrl: trimmed.prUrl
      };
    })
  };
}

function maxDate(values) {
  return values.filter(Boolean).sort().pop() || null;
}

function collectKinds(workflows) {
  const kinds = new Set();
  for (const workflow of workflows) {
    for (const check of workflow.checks || []) {
      if (CONTRACT_KIND_ORDER.includes(check.kind)) kinds.add(check.kind);
    }
    for (const report of workflow.reports || []) {
      if (CONTRACT_KIND_ORDER.includes(report.kind)) kinds.add(report.kind);
    }
  }
  return CONTRACT_KIND_ORDER.filter((kind) => kinds.has(kind));
}

function buildRepoPayload(entry) {
  const workflows = [...(entry.workflows || [])].sort((a, b) => a.name.localeCompare(b.name));
  const checks = workflows.flatMap((workflow) => workflow.checks || []);
  // Auxiliary jobs (baseline-pin matches, setup) stay visible in the detail
  // view but do not dilute contract check totals.
  const contractChecks = checks.filter((check) => check.kind !== 'other');
  const outcomes = contractChecks.map(checkOutcome);
  const reports = workflows.flatMap((workflow) => workflow.reports || []);
  const repo = entry.repo;

  return {
    repo,
    name: repo.split('/').pop(),
    url: `https://github.com/${repo}`,
    status: repoStatus(workflows),
    kinds: collectKinds(workflows),
    workflowCount: workflows.length,
    checkCount: contractChecks.length,
    passedChecks: outcomes.filter((outcome) => outcome === 'pass').length,
    failedChecks: outcomes.filter((outcome) => outcome === 'fail').length,
    pendingChecks: outcomes.filter((outcome) => outcome === 'pending').length,
    neutralChecks: outcomes.filter((outcome) => outcome === 'neutral').length,
    reportCount: reports.length,
    breakingFindings: reports.reduce((sum, report) => sum + report.findingsCount, 0),
    warningCount: reports.reduce((sum, report) => sum + (report.warningCount || 0), 0),
    validationFindings: reports.reduce((sum, report) => sum + (report.validationFindings || 0), 0),
    latestRunAt: maxDate(workflows.map((workflow) => workflow.latestRun?.createdAt)),
    latestResultAt: maxDate(workflows.map((workflow) => workflow.latestResult?.createdAt)),
    error: entry.error || null,
    stale: workflows.some((workflow) => workflow.stale === true),
    workflows
  };
}

function buildRepoPayloads(entries) {
  const byRepo = new Map();
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!byRepo.has(entry.repo)) {
      byRepo.set(entry.repo, { repo: entry.repo, workflows: [], error: null });
    }
    const target = byRepo.get(entry.repo);
    target.workflows.push(...(entry.workflows || []));
    if (entry.error) target.error = entry.error;
  }
  return [...byRepo.values()]
    .map(buildRepoPayload)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function computeTotals(repos) {
  const workflows = repos.flatMap((repo) => repo.workflows || []);
  const countStatus = (status) => workflows.filter((workflow) => workflow.status === status).length;

  return {
    repoCount: repos.length,
    workflowCount: workflows.length,
    checkCount: repos.reduce((sum, repo) => sum + (repo.checkCount || 0), 0),
    contractReports: repos.reduce((sum, repo) => sum + (repo.reportCount || 0), 0),
    breakingFindings: repos.reduce((sum, repo) => sum + (repo.breakingFindings || 0), 0),
    warningCount: repos.reduce((sum, repo) => sum + (repo.warningCount || 0), 0),
    validationFindings: repos.reduce((sum, repo) => sum + (repo.validationFindings || 0), 0),
    passingRepos: repos.filter((repo) => repo.status === 'pass').length,
    failingRepos: repos.filter((repo) => repo.status === 'fail').length,
    pendingRepos: repos.filter((repo) => repo.status === 'pending').length,
    noRunRepos: repos.filter((repo) => repo.status === 'no-runs').length,
    passingWorkflows: countStatus('pass'),
    failingWorkflows: countStatus('fail'),
    pendingWorkflows: countStatus('pending'),
    disabledWorkflows: countStatus('disabled'),
    noRunWorkflows: countStatus('no-runs'),
    lastActivityAt: maxDate(repos.map((repo) => repo.latestRunAt)),
    lastResultAt: maxDate(repos.map((repo) => repo.latestResultAt))
  };
}

function failureReason(workflow) {
  if (workflow.status === 'disabled') return 'Workflow is not active';
  const failed = workflow.checks.find((check) => checkOutcome(check) === 'fail');
  if (failed?.report?.errors?.length) return failed.report.errors[0];
  if (failed) return `${failed.name} failed`;
  const report = workflow.reports.find((item) => item.outcome === 'fail');
  if (report) return `${report.contractId || report.kind} reports ${report.status}`;
  return 'Compatibility check failed';
}

function buildRecentFailures(repos) {
  const failures = [];
  for (const repo of repos) {
    for (const workflow of repo.workflows || []) {
      if (workflow.status !== 'fail' && workflow.status !== 'disabled') continue;
      failures.push({
        repo: repo.repo,
        repoId: repo.repo.replace('/', '--'),
        workflowName: workflow.name,
        workflowPath: workflow.path,
        status: workflow.status,
        run: workflow.latestResult || null,
        reason: failureReason(workflow)
      });
    }
  }
  return failures
    .sort((a, b) => new Date(b.run?.createdAt || 0) - new Date(a.run?.createdAt || 0))
    .slice(0, 12);
}

module.exports = {
  MAX_FINDINGS,
  MAX_HISTORY,
  CONTRACT_KIND_ORDER,
  isContractWorkflow,
  isOnboardedWorkflowContent,
  runOutcome,
  workflowStatus,
  repoStatus,
  statusFromReport,
  jobKind,
  checkIdFromJobName,
  summarizeReport,
  checkOutcome,
  buildChecks,
  trimRun,
  buildWorkflowSnapshot,
  buildRepoPayload,
  buildRepoPayloads,
  computeTotals,
  buildRecentFailures
};

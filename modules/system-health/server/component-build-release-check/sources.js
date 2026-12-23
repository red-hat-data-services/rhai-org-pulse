const yaml = require('js-yaml');

const WORKFLOW_PATH = /^\.github\/workflows\/[a-zA-Z0-9._-]{1,120}\.ya?ml$/;
const CANDIDATE = /component[ _-]*build[ _-]*release[ _-]*check|pr[ _-]*build[ _-]*validation|konflux[ _-]*(?:build[ _-]*)?(?:simulat|validat)/i;
const BUILD_STEP = /(?:^|[\s/])(?:validate-build|validate-konflux-image)\.sh(?:\s|$)|\b(?:docker|podman)\s+(?:buildx\s+)?build\b|\b(?:kustomize\s+build|kubectl\s+kustomize|kubeconform)\b|\bmake\s+[\w-]*[Bb]uild\b/m;
const BUILD_ACTION = /^docker\/build-push-action@/;

// Review the *commands*, not just job names, before adding a deploy adapter.
// These cover component deployment / reconciliation, not the full mocked-peer lane.
const runtime = {
  'opendatahub-io/kubeflow': [
    ['kind-deploy', 'Deploy both PR images into Kind and assert reconcile evidence', /validate-build\.sh kind\b/]
  ],
  'opendatahub-io/models-as-a-service': [
    ['controller-kind', 'Deploy the controller and assert the Tenant image contract', /validate-build\.sh kind\b/]
  ],
  'opendatahub-io/mlflow-operator': [
    ['operator-integration-kind', 'Validate operator integration', /validate-build\.sh operator\b/]
  ],
  'opendatahub-io/trainer': [
    ['operator-integration', 'Create Trainer CR and verify reconcile', /kubectl apply[^\n]*trainer\.yaml/]
  ],
  'opendatahub-io/model-registry': [
    ['operator-integration', 'Validate operator integration', /validate-build\.sh operator\b/]
  ],
  'opendatahub-io/feast': [
    ['operator-image-e2e', 'Deploy the operator and reconcile a FeatureStore', /validate-build\.sh operator-e2e\b/]
  ],
  'opendatahub-io/ai-gateway-controller': [
    ['operator-kind-smoke', 'Run operator Kind smoke', /validate-build\.sh operator-smoke\b/]
  ],
  'opendatahub-io/feast-module-operator': [
    ['operator-e2e-odh', 'Run the operator e2e against the PR image', /validate-build\.sh e2e\b/],
    ['operator-e2e-rhoai', 'Run the operator e2e against the PR image', /validate-build\.sh e2e\b/]
  ],
  'opendatahub-io/odh-dashboard': [
    ['rhaii-runtime-validation', 'Validate RHAII runtime and packaged assets', /kubectl\b/],
    ['operator-integration', 'Check container status and validate', /kubectl\b/],
    ['operator-integration', 'Create Dashboard CR and verify reconciliation starts', /kubectl apply\b/]
  ],
  'opendatahub-io/odh-model-controller': [
    ['controller-image', 'Deploy both PR images with the repository KinD smoke test', /validate-build\.sh kind\b/]
  ]
};

const LIMITATIONS = {
  'opendatahub-io/kubeflow': 'KinD checks reconciliation after loading two PR images from the build jobs.',
  'opendatahub-io/kuberay': 'The PR check validates the build and manifests; its optional Kind deploy only runs on manual dispatch.',
  'opendatahub-io/models-as-a-service': 'KinD loads images from the PR build jobs and checks the Tenant image contract.',
  'opendatahub-io/mlflow-operator': 'KinD deploys the PR operator image and checks operator integration. The separate image provenance artifact is not a behavioral test report.',
  'opendatahub-io/trainer': 'KinD deploys the PR operator and trainer images, checks reconciliation and confirms operand image wiring. The full operator E2E suite runs separately.',
  'opendatahub-io/model-registry': 'KinD runs a real operator and MySQL sample; it verifies reconciliation and the loaded PR server image.',
  'opendatahub-io/feast': 'KinD checks FeatureStore readiness and the PR-built operator and feature-server images.',
  'opendatahub-io/ai-gateway-controller': 'KinD uses stub prerequisite CRDs and checks controller image wiring and owner references, not full Ready.',
  'opendatahub-io/feast-module-operator': 'Separate ODH and RHOAI KinD jobs exercise the PR image and its selected deployment overlay.',
  'opendatahub-io/odh-dashboard': 'KinD checks PR-image rollout, the RHAII smoke deployment, and that the Dashboard operator starts reconciliation; not full platform provisioning.',
  'opendatahub-io/odh-model-controller': 'KinD smoke loads both PR images and checks the xKS admission/startup path.',
  'opendatahub-io/ray-module-operator': 'The PR check validates the build, manifests and image smoke. Its Kind deployment is optional on manual dispatch and is not counted.',
  'opendatahub-io/model-registry-operator': 'The combined validation script is tracked as one build validation check, not as a separately attributable deploy result.',
  'opendatahub-io/kserve': 'The simulator workflow builds images and checks manifests. Separate KServe E2E workflows do not consume this simulator’s evidence.'
};

const validSha = (sha) => typeof sha === 'string' && /^[a-f0-9]{40}$/.test(sha);
const positiveId = (id) => Number.isSafeInteger(id) && id > 0;
// Blank control characters in public metadata before storing or rendering it.
// eslint-disable-next-line no-control-regex
const cleanText = (value, size = 160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, size) : '';

function workflowCandidate({ path, name, state }) {
  return typeof path === 'string' && WORKFLOW_PATH.test(path) && state !== 'deleted' &&
    (CANDIDATE.test(path) || CANDIDATE.test(cleanText(name)));
}

function inspectWorkflow(repo, path, body) {
  const workflow = yaml.load(body);
  const triggers = workflow?.on;
  const hasPullRequest = Array.isArray(triggers) ? triggers.includes('pull_request')
    : triggers === 'pull_request' || Object.hasOwn(triggers || {}, 'pull_request');
  if (!workflow?.jobs || typeof workflow.jobs !== 'object' || !hasPullRequest) return [];
  // A recognizable filename alone is not discovery. Require a real simulator
  // interface in the body in addition to at least one concrete validation step.
  const simulator = /\bkonflux\b|\.tekton\/|validate-build\.sh|component-build-release-check/i.test(body);
  if (!simulator) return [];
  const adapters = /\/(?:rhoai-)?pr-build-validation\.ya?ml$/.test(path) && Object.hasOwn(runtime, repo) ? runtime[repo] : [];
  const selectors = [];
  for (const [jobId, job] of Object.entries(workflow.jobs).slice(0, 80)) {
    if (!Array.isArray(job?.steps) || /^(?:summary|check-skip|gate|changes|relevance)$/.test(jobId)) continue;
    const jobName = cleanText(job.name || jobId);
    for (const step of job.steps.slice(0, 80)) {
      const stepName = cleanText(step?.name);
      if (!stepName || step['continue-on-error']) continue;
      const run = typeof step.run === 'string' ? step.run : '';
      const deploy = adapters.find(([id, name, command]) => id === jobId && name === stepName && command.test(run));
      if (deploy || BUILD_STEP.test(run) || BUILD_ACTION.test(step.uses || '')) {
        const lane = deploy ? 'runtime' : 'build';
        if (!stepName.includes('${{')) {
          selectors.push({ lane, jobName, stepName });
          continue;
        }
        // Dynamic step names are accepted only when their *one* shared matrix
        // axis is literal, bounded and the same axis used for the job name.
        const match = stepName.match(/\$\{\{\s*matrix\.([a-zA-Z0-9_-]+)\s*\}\}/);
        if (!match || !jobName.includes(match[0])) continue;
        const values = job.strategy?.matrix?.[match[1]];
        if (!Array.isArray(values) || values.length > 12) continue;
        for (const value of values) {
          if (typeof value !== 'string' || !/^[a-zA-Z0-9._-]{1,40}$/.test(value)) continue;
          const expandedJob = jobName.replace(match[0], value);
          const expandedStep = stepName.replace(match[0], value);
          if (!expandedJob.includes('${{') && !expandedStep.includes('${{')) {
            selectors.push({ lane, jobName: expandedJob, stepName: expandedStep });
          }
        }
      }
    }
  }
  return selectors;
}

module.exports = { workflowCandidate, inspectWorkflow, LIMITATIONS, validSha, positiveId, cleanText };

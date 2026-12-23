const { buildRepoPayloads, buildWorkflowSnapshot, summarizeReport } = require('../../server/api-contracts/transform');

// Synthetic data for route, view, and browser tests only. Not loaded by demo storage.
const org = 'example-org';
const lastSyncedAt = '2026-01-02T00:00:00Z';

function job(name, conclusion = 'success') {
  return { name, status: 'completed', conclusion };
}

function openapi(contractId, status, findings = []) {
  return summarizeReport({ contract_id: contractId, status, baselines: [{ findings }] }, {
    name: `contract-report-${contractId}`
  });
}

function crd(id, glob) {
  return summarizeReport({ crd_glob: glob, status: 'compatible' }, { id, name: 'crd-contract-report' });
}

const cases = [
  {
    name: 'breaking-provider', conclusion: 'failure',
    jobs: [job('api-contract (catalog-v1) / check', 'failure'), job('api-contract (catalog-internal-v1) / check')],
    reports: [
      openapi('catalog-v1', 'breaking', [{
        id: 'response-property-enum-value-added', level: 3, text: 'Added the backordered enum value.'
      }]),
      openapi('catalog-internal-v1', 'compatible')
    ]
  },
  {
    name: 'new-provider', conclusion: 'success',
    jobs: [job('api-contract-coverage / coverage'), job('api-contract (inventory-v1) / check')],
    reports: [openapi('inventory-v1', 'new')]
  },
  {
    name: 'crd-provider', conclusion: 'success',
    jobs: [job('crd-contract-charts / check'), job('crd-contract-config / check')],
    reports: [crd(1, 'charts/crds/*.yaml'), crd(2, 'config/base/*.yaml')]
  },
  { name: 'consumer-service', conclusion: 'success', jobs: [job('BFF contract vs upstream main')] },
  { name: 'pending-provider', conclusion: 'action_required' }
];

const payloads = buildRepoPayloads(cases.map(({ name, conclusion, jobs, reports }, i) => {
  const id = i + 1;
  const repo = `${org}/${name}`;
  return {
    repo,
    workflows: [buildWorkflowSnapshot({ id, name: 'API contract', path: '.github/workflows/api-contract.yml' }, {
      runs: [{ id, run_number: id, status: 'completed', conclusion, created_at: '2026-01-01T00:00:00Z' }],
      jobs,
      reports
    }, repo)]
  };
}));

module.exports = {
  org,
  lastSyncedAt,
  repoCount: payloads.length,
  discovery: { fetchedAt: lastSyncedAt, cache: 'fresh', scannedRepoCount: 8 },
  repos: Object.fromEntries(payloads.map((repo) => [`${org}--${repo.name}`, repo]))
};

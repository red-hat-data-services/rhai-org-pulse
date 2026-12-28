const { attributableRun, linkedFindings, registerCatalog } = require('../../server/catalog');
const { buildDefinitions, ensureSnapshotIndex, publishBranch } = require('../../scripts/catalog-sync.cjs');

const project = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows';

function catalogRequests(entries, executions, { findings = [], release = [], workflowCount = entries.length } = {}) {
  const snapshots = (branch, rows) => [
    { kind: 'branch-head', branch, branch_commit_sha: 'abc', is_default_branch: branch === 'main',
      workflow_count: branch === 'main' ? workflowCount : rows.length },
    ...rows.map(entry => ({ ...entry, kind: 'workflow', branch, branch_commit_sha: 'abc' }))
  ];
  const documents = {
    'workflow-catalog-snapshots': [...snapshots('main', entries), ...snapshots('rhoai-3.6', release)],
    'workflow-executions': executions,
    'workflow-root-causes': findings
  };
  function matches(row, query) {
    if (query.term) return Object.entries(query.term).every(([key, value]) => row[key] === value);
    if (query.terms) return Object.entries(query.terms).every(([key, values]) => values.includes(row[key]));
    if (query.exists) return row[query.exists.field] != null;
    const { filter = [], must_not = [], should = [], minimum_should_match = 0 } = query.bool;
    return filter.every(clause => matches(row, clause)) && !must_not.some(clause => matches(row, clause))
      && should.filter(clause => matches(row, clause)).length >= minimum_should_match;
  }
  const routes = new Map();
  registerCatalog({ get: (path, _, handler) => routes.set(path, handler) }, {
    requireAuth: () => {}, safe: handler => handler, visibleJiraIssues: query => query,
    search: async (index, { query, size, sort, search_after: after }) => {
      let rows = documents[index].filter(row => matches(row, query));
      if (sort?.[0]?.workflow_id === 'asc') {
        rows.sort((a, b) => a.workflow_id.localeCompare(b.workflow_id));
        if (after) rows = rows.slice(rows.findIndex(row => row.workflow_id === after[0]) + 1);
      }
      return { hits: { hits: rows.slice(0, size).map(row => ({ _source: row, sort: [row.workflow_id] })) } };
    }
  });
  return async (path, query, workflowId) => {
    const json = vi.fn();
    await routes.get('/catalog/workflows' + path)({ query, params: { branch: 'main', workflowId } }, { json });
    return json.mock.calls[0][0];
  };
}

const definition = (id, suites) => ({ workflow_id: id, workflow: id, title: id, id_kind: 'stable', suites });
const execution = (id, workflow, telemetrySuite, verdict, day, version = '3.6') => ({
  execution_id: id, workflow_id: workflow, workflow, verdict, telemetry_suite: telemetrySuite,
  specs_branch: 'main', rhoai_version: version, timestamp: `2026-12-${day}T10:00:00Z`
});

describe('workflow catalog', () => {
  it('uses recorded specs provenance and verifies any GitLab branch inference', () => {
    const run = { ci_platform: 'gitlab', ci_branch: 'main', ci_commit_sha: 'abc', ci_job_url: `${project}/-/jobs/123` };
    expect(attributableRun(run, 'main')).toMatchObject({ specs_commit_sha: 'abc', branchSource: 'verified CI' });
    expect(attributableRun({ ...run, ci_job_url: 'https://gitlab.cee.redhat.com/another/project/-/jobs/123' }, 'main')).toBeNull();
    expect(attributableRun({ ...run, specs_branch: 'rhoai-3.6' }, 'main')).toBeNull();
    expect(attributableRun({ ...run, specs_branch: 'rhoai-3.6', specs_commit_sha: 'def' }, 'rhoai-3.6'))
      .toMatchObject({ specs_commit_sha: 'def', branchSource: 'recorded' });
  });

  it('matches Jira findings by invocation and workflow and labels shared findings', () => {
    const runs = [
      { invocation_id: 'invocation-1', workflow: 'demo', execution_id: 'one' },
      { invocation_id: 'invocation-1', workflow: 'demo', execution_id: 'two' }
    ];
    const findings = [
      { run_id: 'invocation-1', impacted_workflows: ['other'], bug_key: 'RHAI-1' },
      { run_id: 'invocation-1', impacted_workflows: ['demo'], bug_key: 'RHAI-2' }
    ];
    expect(linkedFindings(findings, runs)).toEqual([
      { ...findings[1], execution_id: null, association: 'Shared workflow finding in invocation' }
    ]);
  });

  it('filters Catalog definitions and execution history by suite and omits Smoke memberships and executions', async () => {
    const request = catalogRequests([
      definition('aramco', ['aramco', 'smoke']), definition('unrecorded', ['aramco']),
      definition('gate', ['release-gate']), definition('regression', ['regression'])
    ], [
      execution('smoke', 'aramco', 'smoke', 'FAIL', '16'),
      execution('regression', 'regression', 'regression', 'FAIL', '15'),
      execution('gate-hyphen', 'gate', 'release-gate', 'PASS', '14'),
      execution('gate-underscore', 'gate', 'release_gate', 'PASS', '13'),
      execution('external', 'aramco', 'aramco', 'PASS', '12')
    ]);
    const external = await request('', { externalOnly: 'true' });
    expect(external.suites).toEqual(['aramco', 'regression', 'release_gate']);
    expect(external.entries.map(row => [row.workflow_id, row.suites, row.latest?.execution_id])).toEqual([
      ['aramco', ['aramco'], 'external'], ['gate', ['release_gate'], 'gate-hyphen'], ['unrecorded', ['aramco'], undefined]
    ]);
    const aramco = await request('', { externalOnly: 'true', suite: 'aramco', search: 'unrecorded' });
    expect(aramco.suites).toEqual(external.suites);
    expect(aramco.entries.map(row => row.workflow_id)).toEqual(['unrecorded']);
    expect(aramco.counts).toMatchObject({ defined: 1, recorded: 0, noRun: 1 });
    const allSuites = await request('', { externalOnly: 'false' });
    expect(allSuites.entries.find(row => row.workflow_id === 'aramco')).toMatchObject({ latest: { execution_id: 'external' }, lastFailure: null });
    expect(allSuites.entries.some(row => row.workflow_id === 'regression')).toBe(true);
    const gateRuns = await request('/:branch/:workflowId/runs', { externalOnly: 'true', suite: 'release_gate' }, 'gate');
    expect(gateRuns.entries.map(row => row.execution_id)).toEqual(['gate-hyphen', 'gate-underscore']);
  });

  it('includes an earlier failure without replacing the latest verdict and respects the execution scope', async () => {
    const request = catalogRequests([
      definition('recovered', ['aramco']), definition('passing', ['aramco']), definition('error', ['aramco'])
    ], [
      execution('latest-pass', 'recovered', 'aramco', 'PASS', '17'),
      execution('other-suite-failure', 'passing', 'regression', 'FAIL', '16'),
      execution('passing', 'passing', 'aramco', 'PASS', '15'),
      execution('error', 'error', 'aramco', 'ERROR', '14'),
      execution('older-failure', 'recovered', 'aramco', 'FAIL', '13', '3.5')
    ]);
    const suite = { suite: 'aramco', externalOnly: 'true' };
    const history = await request('', { ...suite, state: 'historyFailed' });
    expect(history.counts).toMatchObject({ failed: 1, historyFailed: 2 });
    expect(history.entries.map(row => row.workflow_id)).toEqual(['error', 'recovered']);
    expect(history.entries[1]).toMatchObject({ latest: { verdict: 'PASS' }, lastFailure: { execution_id: 'older-failure' } });
    const version = await request('', { ...suite, state: 'historyFailed', version: '3.6' });
    expect(version.entries.map(row => row.workflow_id)).toEqual(['error']);
    const latest = await request('', { ...suite, state: 'failed' });
    expect(latest.entries.map(row => row.workflow_id)).toEqual(['error']);
  });

  it('includes both spellings of 3.6 GA in catalog results and workflow history', async () => {
    const request = catalogRequests([
      definition('journey', ['aramco']), definition('legacy-journey', ['aramco'])
    ], [
      execution('early-access', 'journey', 'aramco', 'FAIL', '17', '3.6.0-ea.1'),
      execution('ga', 'journey', 'aramco', 'PASS', '16', '3.6.0'),
      execution('legacy-ga', 'journey', 'aramco', 'PASS', '15', '3.6'),
      execution('legacy-only', 'legacy-journey', 'aramco', 'PASS', '15', '3.6')
    ]);
    const scope = { version: '3.6.0' };
    const list = await request('', scope);
    expect(list.entries.map(row => row.latest?.execution_id)).toEqual(['ga', 'legacy-only']);
    const history = await request('/:branch/:workflowId/runs', scope, 'journey');
    expect(history.entries.map(row => row.execution_id)).toEqual(['ga', 'legacy-ga']);
  });

  it('filters by primary and additional product areas and sorts all eligible rows before paging', async () => {
    const alpha = { ...definition('alpha', ['aramco']), primary_area: 'Model serving', has_committed_plan: true, tasks_total: 2 };
    const beta = { ...definition('beta', ['release_gate']), primary_area: 'Data science', has_committed_plan: true, tasks_total: 3 };
    const zulu = { ...definition('zulu', ['aramco']), primary_area: 'Workbench', areas: ['Model serving'], has_committed_plan: true, tasks_total: 8 };
    const other = Array.from({ length: 25 }, (_, index) => definition(`workflow-${index}`, ['aramco']));
    const request = catalogRequests([alpha, beta, zulu, ...other], [
      { ...execution('alpha-execution', 'alpha', 'aramco', 'PASS', '17'), invocation_id: 'a', duration_s: 2 },
      { ...execution('zulu-execution', 'zulu', 'aramco', 'FAIL', '14'), invocation_id: 'z', duration_s: 15 }
    ], { findings: ['RHAI-1', 'RHAI-1', 'RHAI-2'].map(bug_key => ({ run_id: 'z', workflow: 'zulu', action: 'FILED', bug_key })) });

    const first = await request('', {});
    expect(first.areas).toEqual(['Data science', 'Model serving', 'Workbench']);
    expect(first.entries.some(row => row.workflow_id === 'zulu')).toBe(false);
    const scoped = await request('', { area: 'Model serving', suite: 'aramco', state: 'failed' });
    expect(scoped.entries.map(row => row.workflow_id)).toEqual(['zulu']);
    expect(scoped.counts).toMatchObject({ defined: 2, recorded: 2, failed: 1 });

    for (const [sort, ascending, descending] of [
      ['workflow', 'alpha', 'zulu'], ['area', 'beta', 'zulu'], ['tasks', 'alpha', 'zulu'],
      ['latest', 'zulu', 'alpha'], ['duration', 'alpha', 'zulu'], ['filed', 'alpha', 'zulu']
    ]) {
      expect((await request('', { sort, direction: 'asc' })).entries[0].workflow_id).toBe(ascending);
      expect((await request('', { sort, direction: 'desc' })).entries[0].workflow_id).toBe(descending);
    }
    const filed = await request('', { sort: 'filed', direction: 'desc' });
    expect(filed.entries[0].filed).toBe(2);
    expect(filed.entries[1]).toMatchObject({ workflow_id: 'alpha', filed: 0 });
    expect(filed.entries[2].latest).toBeNull();
    expect((await request('', { sort: 'filed', direction: 'desc', cursor: filed.nextCursor })).entries.every(row => !row.latest)).toBe(true);
  });

  it('sorts by the visible comparison with main', async () => {
    const stable = { ...definition('alpha', ['aramco']), definition_hash: 'same' };
    const changed = { ...definition('bravo', ['aramco']), definition_hash: 'old' };
    const request = catalogRequests([stable, changed], [], {
      release: [stable, { ...changed, definition_hash: 'new' }, definition('charlie', ['aramco'])]
    });
    const scope = { branch: 'rhoai-3.6', compare: 'true', sort: 'comparison' };
    expect((await request('', { ...scope, direction: 'asc' })).entries.map(row => row.workflow_id)).toEqual(['bravo', 'charlie', 'alpha']);
    expect((await request('', { ...scope, direction: 'desc' })).entries.map(row => row.workflow_id)).toEqual(['alpha', 'charlie', 'bravo']);
  });

  it('reads every page of a complete snapshot for the Catalog and for comparisons', async () => {
    const entries = Array.from({ length: 1001 }, (_, index) => definition(`workflow-${String(index).padStart(4, '0')}`, ['aramco']));
    const last = entries.at(-1);
    const request = catalogRequests(entries, [], { release: [last] });

    expect(await request('', { search: last.workflow_id })).toMatchObject({ entries: [{ workflow_id: last.workflow_id }] });
    expect(await request('', { branch: 'rhoai-3.6', compare: 'true' })).toMatchObject({ entries: [{ comparison: 'Unchanged' }] });
  });

  it('rejects a partial snapshot but still finds an individual definition', async () => {
    const entry = definition('demo', ['aramco']);
    const request = catalogRequests([entry], [], { workflowCount: 2 });

    await expect(request('', {})).rejects.toThrow('Incomplete workflow snapshot');
    expect(await request('/:branch/:workflowId', {}, entry.workflow_id)).toMatchObject({ entry });
  });

  it('preserves repeated task ordinals across plans and accepts legacy branch metadata', () => {
    const docs = buildDefinitions(new Map([
      ['tests/smoke/demo/demo.spec.ts', ''],
      ['tests/smoke/demo/tasks/setup/00-create-project.md', '# Task 00 – Create project\n\n## Summary\nPrepare the workspace.\n\n## User Context\n- User: ADMIN\n- App: dashboard\n\n## Execution Plan\nNever publish this.'],
      ['tests/smoke/demo/tasks/recovery/00-clean-up.md', '# Task 00 – Clean up']
    ]), { name: 'rhoai-3.6', default: false, commit: { id: 'a'.repeat(40) } });
    expect(docs[0]).toMatchObject({ branch: 'rhoai-3.6', id_kind: 'derived', workflow_id: 'demo', tasks_total: 2, plans_total: 2 });
    expect(docs[0].tasks[1]).toEqual({ plan: 'setup', ordinal: '00', title: 'Create project', summary: 'Prepare the workspace.', role: 'ADMIN', app: 'dashboard' });
    expect(docs[0].description).toBeUndefined();
  });

  it('compares execution-plan edits without storing their text in task display fields', async () => {
    const build = (name, instruction) => buildDefinitions(new Map([
      ['tests/smoke/demo/demo.spec.ts', 'export const meta = {\n  "id": "demo"\n};'],
      ['tests/smoke/demo/tasks/00-do-work.md', `# Task 00 – Do work\n\n## Summary\nPrepare the workspace.\n\n## Execution Plan\n${instruction}`]
    ]), { name, default: false, commit: { id: 'abc' } })[0];
    const main = build('main', 'First execution instruction.');
    const release = build('rhoai-3.6', 'Updated execution instruction.');
    expect(release.tasks).toEqual(main.tasks);
    expect(JSON.stringify(release)).not.toContain('Updated execution instruction.');
    expect(release.definition_hash).toBe(main.definition_hash);
    expect(release.task_plan_hash).not.toBe(main.task_plan_hash);

    const scope = { branch: 'rhoai-3.6', compare: 'true' };
    const current = catalogRequests([main], [], { release: [release] });
    expect(await current('', scope)).toMatchObject({ entries: [{ comparison: 'Definition changed' }] });
    const legacy = catalogRequests([{ ...main, schema_version: '2.0' }], [], { release: [release] });
    expect(await legacy('', scope)).toMatchObject({ entries: [{ comparison: 'Unchanged' }] });
  });

  it('initializes a missing Catalog index and accepts the same mapping behind a versioned alias', async () => {
    const index = 'workflow-catalog-snapshots';
    let current = null;
    const opensearch = vi.fn(async (method, path, body) => {
      if (method === 'GET') return current;
      current = { [`${index}-v2`]: body };
      return null;
    });
    await ensureSnapshotIndex(opensearch);
    expect(opensearch.mock.calls).toEqual([
      ['GET', `${index}/_mapping`, undefined, [404]],
      ['PUT', index, { mappings: { dynamic: 'strict', properties: expect.objectContaining({ kind: { type: 'keyword' } }) } }, [400]],
      ['GET', `${index}/_mapping`]
    ]);
    opensearch.mockClear();
    await ensureSnapshotIndex(opensearch);
    expect(opensearch.mock.calls).toEqual([['GET', `${index}/_mapping`, undefined, [404]]]);
  });

  it('rejects an incompatible auto-created Catalog index before attempting any writes', async () => {
    const opensearch = vi.fn().mockResolvedValue({
      'workflow-catalog-snapshots': { mappings: { properties: { kind: { type: 'text' } } } }
    });
    await expect(ensureSnapshotIndex(opensearch)).rejects.toThrow('needs the strict mapping printed by --mapping');
    expect(opensearch.mock.calls).toEqual([['GET', 'workflow-catalog-snapshots/_mapping', undefined, [404]]]);
  });

  it('keeps the previous snapshot visible after a partial write', async () => {
    const previous = { _seq_no: 5, _primary_term: 1, _source: { branch: 'rhoai-3.6', branch_commit_sha: 'old', sync_status: 'ok' } };
    const opensearch = vi.fn().mockResolvedValueOnce(previous).mockResolvedValueOnce({ errors: true }).mockResolvedValueOnce({});
    const gitlab = vi.fn();
    await expect(publishBranch({ name: 'rhoai-3.6', default: false, commit: { id: 'new' } }, {
      gitlab, opensearch, project, readFiles: async () => new Map([['tests/smoke/demo/demo.spec.ts', '']])
    })).rejects.toThrow('Snapshot upload was incomplete');
    expect(opensearch.mock.calls[1][2]).toContain('rhoai-3.6/new/demo');
    expect(opensearch.mock.calls[2]).toEqual(['PUT', expect.stringContaining('if_seq_no=5'), {
      ...previous._source, sync_status: 'failed'
    }, [409]]);
    expect(gitlab).not.toHaveBeenCalled();
  });
});

const { attributableRun, linkedFindings } = require('../../server/catalog');
const { buildDefinitions, publishBranch } = require('../../scripts/catalog-sync.cjs');

const project = 'https://gitlab.cee.redhat.com/workflow-validation/rhoai-customer-workflows';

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

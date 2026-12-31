# Workflow Validation

Read-only dashboards for workflow executions, task outcomes, costs, and root
cause analysis stored in OpenSearch. The module follows the Org Pulse external
service pattern:

```text
Vue client -> authenticated Org Pulse module routes -> read-only OpenSearch API
```

The browser never receives OpenSearch credentials or calls OpenSearch directly.
An external Director/ETL pipeline owns computation and ingestion; Org Pulse
builds read-only searches and presents their results.

Cost tiles and table cells are hidden by default. Typing `iddqd` anywhere in
the module toggles their visibility for the lifetime of the loaded SPA. This is a display
preference, not an authorization boundary: cost fields remain present in the
authenticated backend responses.

Views read saved filters from the URL before their first data request. They
replace the current history entry when filters change. Explicit URL choices
take priority over compatible filters from other Workflow Validation tabs in
the same session. Empty values preserve choices such as **All versions** and
**All time**.

The default version follows the releases registry and includes all phases in
the nearest upcoming RHOAI GA family. The family stays eligible through its
GA date in UTC. A link that uses the default follows that schedule. An explicit
version or a saved pagination cursor retains its release scope.
In Runs, the version picker lists versions with recorded executions for the
selected test suites. A single selected phase shows its own label. Selecting
every recorded version of a family with multiple distinct phases shows **all phases**.
Explicit version selections stay active when a suite filter hides their options.

## Customers report

The Customers tab renders the Workflow Validation Insights explorer. The
backend reads the graph from the published GitLab Pages report and renders it
with the Org Pulse theme. The backend needs HTTPS access to
`workflow-validation-insights-91b4f9.pages.redhat.com`. A first visit can load
the report. The platform refresh job then checks for updates hourly.

The backend keeps the last successful graph in Org Pulse storage at
`workflow-validation-report-cache/report.json` and can use the earlier
`workflow-validation-report/report.json` snapshot as a fallback. A temporary
source failure leaves the saved graph available. The tab shows an unavailable
message if both the source and the saved graph are unavailable. Keep saved
graphs out of Git and container images because they can contain customer data.

## Pagination

Workflow Validation lists use a shared pager with a row range and Previous and
Next controls. Each list keeps its own page. Applying filters, search, or sorting
starts that list at the first page. Lists that load all results display 20 rows
per page. Runs, Jira, Test Results, and Catalog use the sizes supplied to their
existing APIs. Runs and Catalog can restore pages from saved links. Totals and
charts use the full filtered results.

## Jira issue details

The Jira tab combines the Jira reporter search with issues linked to matching
runs. Each Jira key appears once in the table and summary. Jira matches the
selected releases against Affects Version. Run records use the version they
executed. The Component, Status, and Priority filters apply to both the table
and summary. The **Open in Jira** link opens a search for the matching keys.

Linked Jira tickets show the current workflow status and assignee from Jira.
**Unassigned** means Jira confirmed the ticket has no assignee. **Unavailable**
means the dashboard could not verify that field. Filing outcomes such as
**New Jira issue opened** describe what the test run did.

## Version summary

Recent Runs summarizes workflow executions, task outcomes, and total bugs for
all matching runs across pages. Version, Test suites, Run ID, Date Range,
**Contains bugs only** and **Suite runs only** apply to the table and summary.
The Test suites picker shows Aramco and Release Gate by default. Open **More
filters** and select **Display internal suites** to see other suites. With no
individual suite selected, the table and summary include all visible suites.
Only records with a suite and invocation ID belong to this view.

Repeated workflow executions count separately in **Recorded workflows** and
its outcome chart. **Suite coverage** counts each planned workflow once per
verified suite run. It shows how many planned workflows have a result and how
many have no recorded result. The **Runs** card counts all matching runs and
shows how many have a suite plan.
The summary labels a partial count as confirmed and reports how many runs
have unavailable coverage. If coverage is unavailable for every applicable
run, the count is unavailable. The workflow outcome chart uses recorded executions.
Task counts come from execution counters. A missing counter makes that total
unavailable. The task outcome chart requires complete task outcome counts.

Bug occurrences count each linked Jira issue once per matching run. The
summary and per-run counts exclude issues labelled `rca-scope-internal`. The
summary also excludes issues in the **AI Testing + Workflow Validation**
component. Select a total, new, or existing count to preview the unique Jira
issues behind it and open the corresponding search in Jira. The bug filter
includes runs with a verified eligible issue and runs before pagination.
The summary marks partial totals when Jira cannot verify every issue.
Verified labels from completed Jira batches or the cache remain available if a
later batch fails or times out. Runs with unresolved keys keep unavailable exact
counts, while a verified eligible issue still keeps the run in the bug filter.

The table shows suite and run ID, version, FBC fragment, execution time, and
workflow, task, and bug counts. Narrow screens can scroll the table.

The client requests `includeSummary=true` on the existing paged `/test-suites`
API. OpenSearch aggregates execution counts. Org Pulse caches run metadata for
10 seconds. It keeps up to 300 prepared rows for 10 seconds after loading them.
The cache keeps rows near the requested page in the active sort order. Requests
outside that range prepare rows around the requested page.
The summary and total include every run that matches the filters.
The browser keeps the current page and up to three pages on either side. The
first request fills this window. Navigation shows a saved page immediately,
drops pages outside the window, and fetches missing pages in the background.
A click on a page that is still loading waits for that request. The browser
keeps these pages regardless of elapsed time and clears them when the user
refreshes, changes filters, or sorts.
When a new response has a different run order or summary, the browser rebuilds
the window before showing that page.
Suite coverage and Jira associations use batches of at most 200 runs. Jira
label decisions use a one-minute cache. Refresh bypasses the caches. All
database operations are searches.

## Suite runs and ad hoc runs

Recent Runs and the selected run show a GitLab CI badge for announcements
linked to a job in `workflow-validation/rhoai-customer-workflows`. The backend
reads the job status on page load and refresh. The badge links to the GitLab
job. It describes the job, including its setup and reporting phases. Workflow
counts and individual results come from OpenSearch. A failed job shows
**Completed** when its log contains either the CI completion tag for that job
or `[workflow-reporter] RCA agent completed`. Other failed jobs show **Error**.
An unavailable job status shows **Unknown**.

Configure the `WORKFLOW_VALIDATION_GITLAB_TOKEN` module secret with read-only
access to the GitLab Jobs API for this project. The request respects the
backend's `HTTPS_PROXY` and `NO_PROXY` settings.

A **suite run** was scheduled by name in CI (`SUITE=<name>`) for a test suite
defined in the specs repository. Before it starts, CI writes one
announcement to the `workflow-suite-runs` index: the run's `telemetry_suite`,
its `invocation_id`, and the workflows the suite is expected to run. Every
other run is **ad hoc**: a merge request run, a single workflow, or a custom
selection. Carrying a suite's label is not enough; only the announcement makes
a run a suite run.

Recent Runs marks each row `Suite run` or `Ad hoc`. Ad hoc runs stay in the
list with all their results. Announced suite runs with zero execution records
also appear in the list. Their announcement time applies to sorting and
date filters. A version filter requires a known matching version.
For a suite run the Workflows column shows
planned workflows with a result / planned workflows, for example `28 / 30`,
and the count without a result. Its tooltip names the workflows without a
result. **Suite runs only** hides ad hoc runs. Opening a suite run shows the
planned workflow count, the recorded result count, and, when coverage is
available, the number and IDs of planned workflows with no result. Their
execution outcomes are unknown.

How the numbers are derived:

- **Expected** is the announcement's distinct `expected_workflows`, as the
  suite was defined when the run started.
- **Workflows with a result** counts the expected workflows that have at least one execution in
  the run, matched by `workflow_id`. A workflow executed twice counts once. A
  workflow that ran but is not expected is not counted.
- **Coverage is unavailable** unless every execution of the run recorded a
  `workflow_id`. Runs made before the Director sent that field show
  `— / 30`, never a misleading `0 / 30`.
- **No mark is shown** when the announcement index cannot be read. A suite
  run whose expected workflows cannot be read keeps its mark and shows its
  plain workflow count. A missing
  index means no suite runs exist yet, so every run is ad hoc.

The run-list scan reads announcement identities and times and caches them
with the run metadata. Requests with `includeSummary` read coverage across
the filtered runs. Other requests read coverage for the returned page. Each
batch uses one announcement lookup and one execution aggregation. Verified
counts require complete search results.

## Runtime configuration

| Variable | Sensitive | Description |
|----------|-----------|-------------|
| `WORKFLOW_VALIDATION_OPENSEARCH_URL` | No | OpenSearch API URL. Defaults to `http://localhost:9200`. |
| `WORKFLOW_VALIDATION_OPENSEARCH_USERNAME` | Yes | HTTP Basic username for a read-only account. |
| `WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD` | Yes | HTTP Basic password for the same account. |

Authorized administrators may override the non-secret OpenSearch URL and optional
`HTTP_PROXY` / `HTTPS_PROXY` in **Settings → Workflow Validation**. The saved
values take precedence for this module only; deployment environment values remain
fallback defaults. Proxy and endpoint URLs must be credential-free. Username and
password remain Vault/OpenShift-secret-only and are never displayed in the UI.

The credentials are declared in `module.json` and read from `context.secrets`.
For OpenShift, the deployment maps them from `team-tracker-secrets`; production
values are supplied by the Vault Secrets Operator. Each environment supplies
`WORKFLOW_VALIDATION_OPENSEARCH_URL` through its own `team-tracker-config`
ConfigMap; the shared overlay intentionally does not select an OpenSearch
deployment. The module is disabled by default so an unconfigured Org Pulse
installation does not expose a broken dashboard.

Local authenticated development can load the variables into `.env`. To use an
unauthenticated local POC, set only:

```env
WORKFLOW_VALIDATION_OPENSEARCH_URL=http://localhost:9200
```

## Index contract

The module reads three strict-mapping indices:

| Index | Identity | Correlation |
|-------|----------|-------------|
| `workflow-executions` | `execution_id` | Test runs group by `invocation_id`; tests within them use `workflow` |
| `workflow-task-executions` | `task_execution_id` | Join to an execution using `execution_id` |
| `workflow-root-causes` | `root_cause_id` | `run_id` joins to execution `invocation_id`, then `workflow`/`impacted_workflows` |

It also reads the optional `workflow-suite-runs` index (identity `suite_run_id`), which joins to a test run by
`telemetry_suite` and `invocation_id`. The read-only account needs search access to it; without access, or
without the index, runs are listed as before. See [Suite runs and ad hoc runs](#suite-runs-and-ad-hoc-runs).

Important rules:

- IDs are opaque; never parse them for display or grouping metadata.
- Filesystem paths are not telemetry identity or query fields.
- The embedded execution `tasks` object is display-only and not indexed. Query
  task data through `workflow-task-executions`.
- `workflow` is the stable grouping/filter/correlation key. `workflow_label` is
  optional display text and must not be used as identity.
- `telemetry_suite` is the explicit test-suite identity. A test run is grouped
  by `telemetry_suite` and `invocation_id`; the UI presents familiar Test Suite
  and Test Run terminology. `telemetry_origin` records where telemetry was
  produced and is display-only—not a filter, search, or aggregation field.
- `rhods_operator_digest` is displayed as the RHODS Build ID. The UI abbreviates
  a known SHA digest to eight characters while preserving the complete value as
  hover text, and reports missing or `unknown` values honestly.
- Execution verdict filters are joined to tasks by `execution_id`. RCA uses an
  unfortunate naming mismatch: root-cause `run_id` joins to execution
  `invocation_id`, then `workflow`/`impacted_workflows` narrows the affected
  tests. Execution `run_id` is obsolete historical ETL data, is no longer
  published, and is never used for RCA correlation. A run verdict is never
  treated as a task status.
- `cost_usd` is per execution and may be summed normally.
- `infra_cost_usd` can repeat across executions and is deduplicated by
  `invocation_id` before summing. Historical ETL documents fall back to
  `run_id` only when `invocation_id` is absent.
- Root causes may not have a Jira key.
- Stakeholder-facing issue lists, charts, and issue counts
  include Jira-linked root causes of any category except `ENVIRONMENT`,
  `CREDENTIAL_EXPOSURE`, `MISSING_PRECONDITION`, and `AUTOMATION_BUG`. This
  includes `FEATURE_REQUEST` findings (RFEs), and new categories are included
  automatically when they have a Jira key. Run detail and workflow history
  retain non-Jira root-cause findings except those four hidden categories.
- Missing fields mean unknown unless their documented business meaning says
  otherwise.
- The dashboard always presents one bounded test run. It defaults to
  the highest numerically ordered RHOAI version, then the newest test-run
  execution recorded for that version. Release, suite, and execution controls
  can select another cohort; the dashboard never defaults to an aggregation
  of historical executions.
- Dashboard metrics and the complete test-results table are scoped to that one
  `rhoai_version`, `telemetry_suite`, and `invocation_id`, except exact-run links
  from Recent Runs. Those links select `telemetry_suite` and `invocation_id`
  across versions. Jira-linked issues
  from the same execution are separated into newly opened issues and existing
  issues encountered without opening another issue.
- The dashboard table omits task counts; task outcomes remain available in the
  execution detail and workflow history views.
- The run overview and execution detail show recorded verdicts. The Failed count includes
  `FAIL` and `ERROR`. Skipped counts explicit skips. Jira findings appear
  beside the verdict. The Recorded workflows doughnut shows the outcomes of recorded
  executions, including records with unknown verdicts. Its pass rate divides
  passed results by all recorded results. The chart header shows how many
  executions the run recorded. The **Suite coverage** section shows how many planned
  workflows have a recorded result when coverage is available.
  No recorded results counts planned workflows without a result. It subtracts
  the distinct planned workflows with a result from the planned total. The
  Suite coverage list names those workflows.
- Overview shows issue counts for the selected run. The new and existing Jira
  issue panels each appear when they have linked issues to show.
- No-issue table cells show an em dash. Keyboard focus and hover explain that
  no Jira-linked issue was recorded.
- Jira uses the scheduled release family when the URL and shared filters
  leave the scope open. It uses All versions when no upcoming family is
  available. RHOAI version, suite, run, run date, and search filter the
  OpenSearch issue list and occurrence counts. The version filter uses
  linked executions.
- **Unique Jira Issues**, the charts, and **Open Blocker and Critical bugs**
  use the Workflow Validation reporter query in Jira. It excludes AIPCC and
  defaults to excluding the configured Team and the AI Testing + Workflow
  Validation component. **Display internal bugs** removes the Team and
  component exclusions. The Jira totals can differ from the run results.
- The RHOAI Version filter also scopes the Jira query by **Affects versions**.
  For example, 3.6.0 matches Jira's 3.6 GA RHOAI release. Tickets without a
  matching Jira affected version appear under **All versions**.
- Each Jira count or chart slice opens its Jira query with the matching
  status, assignment, priority, or component filter. Results sort by Jira
  creation date, newest first. Issues with several components count in each
  component. The assigned and unassigned counts cover open Jira bugs.
- Linked run records can display their FBC fragment as the final six digest
  characters, **View tag**, or the recorded fallback.
- The Jira issue list shows one row per Jira key by default, using the latest
  matching occurrence as its representative and showing the number of matching
  occurrences. Renamed keys count under the current Jira ticket. The checkbox
  switches to every occurrence and its state is shareable in the URL. Both views
  sort by Jira creation date, newest first, with unavailable dates last. Use the
  information button above the counts for an example covering new, unique, and
  existing issue occurrences.
- **Issue Occurrences** groups findings into new filings, matches to existing
  issues, and findings with no recorded outcome. **Unique Jira Issues** groups
  current Jira tickets by open, closed, Internal, and unknown status.
  The assignment split covers the open Jira bugs within those tickets.
  Occurrence and table count links list the distinct Jira keys found in the
  filtered OpenSearch records. Each linked Jira ticket appears once.
- Jira filings imported from Jira use `source: jira`. They contribute a filing
  occurrence and show **Run link unavailable** until their test execution is known.
- Trends uses the suite from the URL or the current session when available.
  It falls back to Release Gate, then to the most recently active suite in the
  selected version and date range. It charts pass rate, test volume, newly opened Jira issues,
  and existing issues per invocation, with version rollups and exact-run links
  back to the dashboard. Date and release filters remain shareable in the URL.
- Compare requires a test-run group and two dated invocations. Each side is one
  exact test run, and Jira issue linkage remains constrained to its run IDs.

The source mappings maintained by the workflow-validation Director are the
authoritative schema. When mappings change, update backend queries, this
contract, representative tests, and affected Vue transformations together.

## Operability

- `/api/modules/workflow-validation/status` verifies read access by counting all
  three indices; the reader account does not require cluster-health privileges.
- The module registers a secret connectivity validator for the admin secrets
  API and redacted diagnostics for must-gather.
- Every public module route uses Org Pulse `requireAuth` middleware and carries
  an OpenAPI annotation.
- List endpoints return opaque `nextCursor` values backed by OpenSearch
  `search_after`; callers must not inspect or construct cursor contents.
- Searches are read-only and use bounded cursor pages, `search_after`, or
  composite aggregation pagination as appropriate.

## Recent Runs landing page

The Runs tab opens Recent Runs with Aramco and Release Gate selected on a fresh URL.

Workflow Validation shows a loading bar for foreground requests that last at
least 300 ms. It estimates time from recent successful waits in the current
browser session. When a request exceeds that estimate, the bar shows elapsed time.
Recent Runs, Jira, Compare, and Trends keep the filters visible while their
results load. The bar appears over the blurred results area and clears when
the results are ready, including when several requests are needed for one load.
Each page shows up to 20 matching suite/invocation groups. Select a row or
press Enter to open its exact run. The FBC fragment button shows the final six
characters of the recorded SHA or **View tag** when only a tag is available.
The dialog shows the full reference. **FBC unavailable** opens the reason when
one was recorded. **FBC not recorded** indicates a missing fragment record.
Select up to 50 versions and up to 50 suites. You can also filter by Run ID and
Date Range, or show only runs with bugs. Date Range
supports All time, Last 7/30/90 days, and Custom dates. Choices update results
immediately. Run ID search waits for a 300 ms typing pause. Click a sortable
column heading to sort all matching runs. Click the active heading again to
reverse its order. Switching columns starts with A–Z for suites, highest first
for versions, and newest first for execution time.
Versions use numeric release order, with GA above EA for the same release.
The legacy `3.6` label shares the `3.6.0` choice and display. EA releases remain
separate. Other partial versions keep their recorded label.

Applied filters appear below the filter controls. Use × to remove one filter
and return to the first page. The summary covers all matching pages and groups
the task total with its Passed, Failed, and Skipped counts.

Clear filters restores the newest-first first page for the selected suite
visibility. Shareable URLs retain filters, sort, and page. Execution dates use
existing execution metadata. Image metadata comes from the
`workflow-execution-images` index.
The image lookup uses `invocation_id.keyword` when the image index maps
`invocation_id` as text with a keyword subfield, or `invocation_id` when it is
already a keyword field.
The page uses `/test-suites?pageSize=20&includeBugs=false&includeBugTickets=true`
and applies its own filters. Run and image metadata share one cache for up to
10 seconds. Image queries use
batches of at most 500 invocation IDs. Refresh bypasses the cache.

Each row also shows **Jira issues**, **No issues recorded**, or **Issues
unavailable**. The link opens a Jira search in a new tab without opening the
run details. Recorded associations supply the keys. Jira labels determine
eligibility: exclude `rca-scope-internal`, regardless of RCA category. The
backend requests labels only and caches verified decisions for up to one minute.
Refresh bypasses that cache. Runs with only Internal-labelled tickets show
**No issues recorded**. Announced runs awaiting execution, missing credentials,
inaccessible tickets, incomplete associations, and service failures show
**Issues unavailable**.

The module consumes the platform `jira` secret group (`JIRA_EMAIL` and
`JIRA_TOKEN`) through `context.secrets`. Credentials stay on the backend.
See [RHAI-10569 details](docs/rhai-10569-bug-ticket-links.md).

See the [Recent Runs contract](docs/rhai-10567-recent-runs-contract.md),
[RHAI-20044 details](docs/rhai-20044-recent-runs-ux.md), and
[API response format](docs/DATA-FORMATS.md). The
[unit-test fixture](__tests__/fixtures/recent-runs.json) is synthetic.

## Browser integration tests

The Workflow Validation browser suite lives in
[`tests/integration/workflow-validation.spec.js`](tests/integration/workflow-validation.spec.js).
Run it from the repository root:

```bash
npx playwright test --config modules/workflow-validation/playwright.config.cjs
```

The configuration starts the frontend locally. Start `npm run dev:server`
separately for the backend route check. CI uses its existing app containers.
The existing shared entrypoint, `tests/integration/workflow-validation.spec.js`
at the repository root, loads this suite with one `require`. The existing CI
command therefore runs the same 27 tests. Test implementations stay inside the
module. This shared entrypoint is the only changed file outside the module;
CODEOWNERS explicitly lists `@adamrdrew` for it, as in PR #1792.


## Workflow descriptions

Org Pulse reads summaries and descriptions from the `workflow-catalog` index.
It matches executions by `workflow_id` first. If an execution has no ID, an
exact, unique `workflow` name can identify its catalog entry. The test list
offers summaries on hover and keyboard focus. Test detail and history show
the description or **Description unavailable**.

### Workflow Catalog

The Workflow Catalog starts with definitions from the selected specs branch.
Use Test suite and Component to narrow the list. Open **More filters** and
select **Display internal suites** to include additional suites. Each column
heading sorts its results. The **Failed or errored in run history** filter can
surface an older failure when the latest result passed. Both the Catalog and
Runs open the same execution and task results.

The catalog reader uses the `workflow-catalog-snapshots` OpenSearch index. The
sync command verifies the configured cluster UUID before writing. It creates
the index with a strict mapping when the index is missing and reports an error
for an incompatible mapping. Use
`node modules/workflow-validation/scripts/catalog-sync.cjs --mapping` to print
that mapping. The sync command reads branch heads and files from the
customer-workflows GitLab project. Inline spec metadata uses a strict JSON
object in `const meta`. Specs without inline metadata use the tag registry.
Run the sync from a network that can reach GitLab
CEE and dev OpenSearch. Configure `WORKFLOW_VALIDATION_GITLAB_TOKEN` and the
`WORKFLOW_CATALOG_URL`, `WORKFLOW_CATALOG_USER`, `WORKFLOW_CATALOG_PASSWORD`,
and `WORKFLOW_CATALOG_CLUSTER_UUID` variables through the runtime's secret and
environment settings.

A branch head points to one complete commit. Publication switches that pointer only after all definitions have been written and verified. Branch-specific execution history uses the recorded specs branch or a verified job URL from the customer-workflows GitLab repository. Runs with no verified branch stay available through Runs. A results query failure displays “Results unavailable.” Workflows with an empty history display “No recorded run.”

#### Snapshot data

The `workflow-catalog-snapshots` index stores two document types. A
`branch-head` record stores the published specs commit, workflow count, sync
time, and sync status. A `workflow` record stores the definition for one
branch and commit, its stable or derived workflow ID, and display fields from
committed task plans. The reader uses the branch head to select definitions
from a complete snapshot.

Snapshot version 2.1 also compares committed task paths and contents by
fingerprint. The API continues to return task display fields. When either
snapshot predates 2.1, the comparison uses the display fields.

Executions match by recorded specs branch and stable workflow ID when both are
available. For older records, a verified GitLab job URL from the
customer-workflows repository identifies the specs branch. A branch-local
workflow name matches executions without a stable ID. Jira findings match by
invocation ID and workflow name.

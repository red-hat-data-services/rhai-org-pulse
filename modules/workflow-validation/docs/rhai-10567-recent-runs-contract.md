# Recent Runs: landing page and data contract

Stories: [RHAI-10567](https://redhat.atlassian.net/browse/RHAI-10567) and
[AIPCC-33215](https://redhat.atlassian.net/browse/AIPCC-33215), with the
[RHAI-20044 refinement](rhai-20044-recent-runs-ux.md).

## Page and navigation

The Runs tab opens Recent Runs inside Workflow Validation. The initial view shows
20 runs, newest first, with Previous and Next controls. A run is one
`telemetry_suite` and `invocation_id` pair. Keep different invocations separate.

Show Test suite, Version, RHOAI build (UTC), and Executed at (UTC). Each column
heading sorts immediately on click. A second click reverses its order. Switching
columns starts with suite A–Z, highest version first, newest build first, or
newest execution first. The initial order is still newest execution first.
Make each run row clickable and keyboard accessible. Missing version, time, or
build date shows an unavailable label. The time is the latest existing execution
`timestamp` in the group. It is not a RHOAI build date.

RHOAI build (UTC) is the verified operator image build time from the
`workflow-execution-images` index. Build and execution timestamps use the same
single-line UTC format, for example `5 Nov 2026, 05:14:40`. Keep `(UTC)` in the
column heading without repeating it in each row. It joins on `invocation_id` equal to
the run `invocationId`. Show `unavailable` when no document exists, the status is
not `verified`, or the date is invalid. Missing build values sort last in both
directions. Build date sorting uses the time as a tie breaker. Dates must be
valid ISO timestamps with an explicit `Z` or numeric timezone offset. The server
normalizes them to UTC. When image documents share an invocation, use the newest
verified build timestamp. Unverified documents cannot replace a verified value.

Multiple versions, suite, run ID, and Date Range filters are optional.
Date Range provides All time, Last 7/30/90 days, and Custom dates. Show date
inputs only for Custom dates. Select versions with OR semantics. Run ID matches
a case-insensitive substring. Date bounds are inclusive UTC calendar days.
Default to newest recorded test first. Sort versions numerically, with GA
above EA for the same release, and suites by displayed name. Sort the full
matching list before pagination. Choices update results immediately.
Run ID search updates after a 300 ms typing pause. Every change resets to page
one and searches all available run groups, including those outside the first page. Clear restores the unfiltered,
newest-first first page. Show the matching range/count.
Filter options come from all groups. Shared detail filters and automatic date
or version defaults do not restrict this page. URL parameters use the `recent`
prefix so reloads retain the current filters, sort, and page.

Clicking a row or pressing Enter opens the existing Overview view as a hidden details route. Pass
`exactRun=1`, suite, and invocation, and clear the version and date bounds. Scope Overview and Charts queries by
suite and invocation across every version in that run.
Verify the selected run before fetching its Overview and Charts data. Show an
error and a link to Recent Runs if that run is missing. Never fall back to a
different run. Ignore responses for earlier route selections.

Dashboard stays active for the selected run and individual test details.
Clicking Dashboard returns to Recent Runs. Do not add another sidebar item.
The existing Overview route remains available for bookmarked links.

## API

Reuse authenticated `GET /api/modules/workflow-validation/test-suites` with
`pageSize=20&includeBugs=false&sortDir=desc`. Do not add another endpoint.

The backend reads every composite aggregation page, groups existing execution
records by suite and invocation, and selects each group's latest metadata.
It applies filters to complete groups, sorts all matching groups, and then
selects a page. It never filters individual executions first in paged mode.
Missing or invalid sort values, including unparseable version labels, sort
last in either direction. Ties
use suite and invocation for a stable order.

Paged parameters:

- `pageSize`: integer from 1 to 200. The landing page requests 20.
- `versions`: repeat for up to 50 selected versions; match any selected version.
- `version`: older single-version parameter; do not combine with `versions`.
- `suite`: exact group metadata match.
- `runQuery`: case-insensitive invocation ID substring.
- `dateFrom`, `dateTo`: optional `YYYY-MM-DD` bounds on the group timestamp.
- `sortField`: `timestamp` (default), `version`, `suite`, or `buildDate`.
- `sortDir`: `desc` (default) or `asc`.
- `cursor`: opaque next/previous anchor, bound to filters, sort, and page size.
- `refresh=true`: bypass the metadata cache (used by Refresh and Retry).

Return lightweight `rows` with `suite`, `invocationId`, `rhoaiVersion`,
`timestamp`, `buildDate`, and `buildDateStatus`, plus `total`, `start`, `end`, `pageSize`, `nextCursor`,
`previousCursor`, `options`, `sortField`, and `sortDir`. Options contain all
available `versions` and `suites`. Null cursors disable the corresponding
button. Complete grouped metadata is cached for up to 10 seconds per runtime
connection. Page, filter, and sort requests reuse that metadata; Refresh and
Retry bypass the cache. Connection changes invalidate reuse. Failed or
disconnected scans are never cached. Legacy calls remain uncached. Newer
insertions do not shift a next-page anchor. A deleted or changed run can alter
page counts. Cursors contain fixed-size hashes of suite and invocation IDs, so long IDs
do not produce oversized URLs. Returned IDs are never truncated. New cursors use v3. Earlier v1/v2 timestamp-sort
cursors remain supported. If a hashed anchor was deleted, or the anchor has no
remaining rows, the page is empty and Previous resets to page one.

Paged responses fetch build metadata before sorting or paging. Each query uses
at most 500 invocation IDs and returns at most 500 invocation groups. Each group
selects one verified image document, ordered by build timestamp descending.
The server caches enriched rows with the run groups for up to 10 seconds.
Page, filter, and sort requests reuse this complete snapshot. Refresh and expiry
reload both indexes. Failed or disconnected enrichment is not cached.
Other consumers keep their existing response shape.
Invalid paged parameters return HTTP 400 before querying OpenSearch. Do not
combine paged mode with legacy `limit`, `latest`, or bug enrichment. Calls
without `pageSize` keep the existing unlimited/full response and optional
`limit=1..200&includeBugs=false` behavior for other consumers. Paged scans fetch metadata only and stop before the next OpenSearch request
when the response closes. An in-flight OpenSearch request keeps its existing
timeout. No new index, stored field, or data migration is required.

## Page states

Show Loading during the first request. Show an empty message only after a
successful empty response. Show an error and Retry on failure. Keep existing
rows during refresh and after a refresh failure. Pagination uses the filters for the displayed results. Disable pagination and
Refresh while loading or waiting for the search delay. Cancel queued searches
on clear, navigation, or unmount. New typing immediately cancels and invalidates
an older request, including responses arriving during the typing delay. Wait for a valid date range before fetching. Cancel earlier requests and ignore stale responses.

## Verification

Server tests cover traversal beyond 20 groups and across composite pages,
full-list filters/options, UTC bounds, both sort directions, timestamp ties,
missing metadata, invalid parameters, cursor isolation, and legacy responses.
Client tests cover initial pagination, recorded-time labels, filter isolation,
URL restoration, exact navigation, loading, retry, and stale responses.
Browser tests cover all 47 synthetic runs, filters outside the first page,
reload and clear, exact navigation, missing runs, and narrow screens.
The fixture is synthetic; the product reads the existing API.

## GPUaaS dev verification — 2026-11-01

The frontend and backend images were built from the PR Dockerfiles at commit
`cb4fa024d2dc51410e8061fbf392caf4178214b2`, using core tag `v2.0.91`.
This revision removes the shared dependency and security changes from the PR.
Both image builds completed, and both deployments are ready. The deployed
backend source matches the PR. Runtime settings and OAuth configuration are
unchanged. The previous image references are saved locally for rollback.

The landing page shows 20 real runs through the existing OpenSearch connection.
View run opened Ad Hoc invocation `1791447487869` with 17 tests: 11 passed and
6 skipped. Its return link opened Recent Runs. No OpenSearch data was updated.

[GPUaaS landing-page screenshot](images/rhai-10567-recent-runs-gpuaas.jpg).
[GPUaaS selected-run screenshot](images/rhai-10567-selected-run-gpuaas.jpg).

## GPUaaS pagination verification — 2026-11-04

Feature source: `9cc551f9`, on `feat/AIPCC-33215-recent-runs-controls`.
Both preview image builds completed and both deployments are ready. The preview
keeps its existing compatible app shell. The standard production build also
passes with the declared core dependency. This deployment targets GPUaaS only.

Live API and browser checks visited all 146 groups across eight pages. The
initial view shows 20 rows and pagination. Checks passed for Previous/Next,
page reload, a run outside the initial 20, filter reload, clear, UTC dates,
oldest-first sorting, and exact-run navigation. The settled page fits 375px and
320px screens; the table scrolls horizontally. No browser errors occurred.
The inventory and document counts stayed unchanged: 712 executions, 4,157 tasks,
and 184 root causes. Runtime settings, storage, and OAuth configuration stayed
unchanged. Previous image references are saved locally for rollback.

The full unit suite passed 6,688 tests, with 11 skipped. The added insertion
case and focused client/server tests passed afterward (25 tests). All 24 browser
integration tests passed. Lint, OpenAPI/module checks, and the production build
passed. Node 26 tests used `--no-experimental-webstorage` and local server access.

[Machine-readable evidence](aipcc-33215-validation.json).
[Initial unfiltered page](images/aipcc-33215-gpuaas-recent-runs.png).
[Filtered page](images/aipcc-33215-gpuaas-filtered.png).

### Automatic-filter follow-up

Frontend source `adb34723` removes Apply filters. Version, suite, date, and sort
choices update immediately. Run ID search waits for a 300 ms typing pause.
Clear filters remains and restores the newest-first, unfiltered first page.
The full unit suite passed 6,692 tests, with 11 skipped. All 127 module
unit tests and 25 browser integration tests passed. The updated
GPUaaS frontend passed the same live checks, including automatic filters,
Clear filters, reload, all eight pages, and narrow screens. Screenshots and the
machine-readable evidence above reflect this frontend revision.

### Review fixes and UI checks — 2026-11-04

Source `786e1a68` addresses disconnected scans, long-ID cursors, repeated metadata
scans, mixed-version exact runs, and stale responses during the typing delay.
Helper functions now document their behavior. The full unit suite passed 6,700
tests (11 skipped), including 135 module tests. All 27 browser integration tests
passed, including mixed-version results and Refresh on a later page.

Both updated images are deployed to GPUaaS. Live browser checks passed for all
146 groups across eight pages, automatic filters, Clear filters, date/sort
controls, old raw-ID page bookmarks, reload, Refresh retaining the current page,
retaining rows after an injected refresh error, Retry recovery, and 320/375px
layouts. Exact-run queries use suite and invocation without a version filter.
Rapid typing sent only the final search. No browser errors occurred. Document
counts and runtime settings stayed unchanged. Screenshots and JSON above now
reflect this revision. Synthetic regression tests cover 9,000-character IDs,
deleted cursor anchors, and mixed-version data without changing stored records.

### Minor review cleanup

Exact-run links now clear the version parameter, matching the exact-run data
queries. One `RECENT_RUNS_PAGE_SIZE` constant controls the requested page size,
response row limit, and page-size label. The page still shows 20 runs at a time.

Source `cf7df25c` passes all 6,700 unit tests (11 skipped) and all 27 browser
integration tests. The updated GPUaaS frontend also passes the live UI checks,
including an empty version in exact-run links, 20 rows per page, automatic
filters, Clear filters, pagination, old page links, Refresh/Retry, and narrow
screens. No browser errors occurred. The JSON evidence reflects this revision.

### Module-owned browser tests

The browser suite and its standalone Playwright config live inside Workflow
Validation. The existing shared entrypoint,
`tests/integration/workflow-validation.spec.js`, contains one `require` that
loads the module-owned suite. This is the only changed file outside the module.
CODEOWNERS explicitly lists `@adamrdrew` for this entrypoint, as in PR #1792.
CI workflows, Makefile, and the root Playwright config are unchanged.

The suite retains all 22 previous browser tests with updated API expectations
and adds five tests for pagination, automatic filtering, refresh, and runs
spanning versions. No test is skipped or disabled by the loader. Both the
standalone module command and the existing shared CI command discover the same
27 tests. The branch also passes 6,739 unit tests (11 skipped), lint, and the
production build.


## Fresh GPUaaS images and CI diagnosis — 2026-11-04

Backend and frontend images were built from runtime code at `4866ecfb` and
rolled out to the GPUaaS preview. Both deployments are ready. The images extend
the existing GPUaaS images and keep its compatible core 2.0.83 frontend shell.
The production frontend build also passes with the declared core dependency.
Image digests, build names, checks, and asset hashes are recorded in
[aipcc-33215-validation.json](aipcc-33215-validation.json).

Live API and browser checks passed against the deployed images. They cover all
146 run groups across eight pages, initial 20 rows, previous/next and reload,
automatic filters, UTC dates, both sort orders, Clear, Refresh, Retry, exact-run
navigation across versions, and 375/320 px screens. Invalid restored date ranges
show validation before a paged request. No browser page errors occurred. Backend
source hashes and frontend asset hashes match the build. Run metadata, document
counts, and runtime configuration match the baseline.

[Fresh initial page](images/aipcc-33215-gpuaas-recent-runs.png).
[Fresh filtered page](images/aipcc-33215-gpuaas-filtered.png).

The [required integration run](https://github.com/red-hat-data-services/rhai-org-pulse/actions/runs/41901136010)
recorded 17 passing and five failing shared tests before the entrypoint fix.
The old shared suite supplied only
`{ rows }`. The page requires pagination metadata and rejects that incomplete
response, so the table, run links, and empty state never appear. One unchanged
shared test reproduced the visible error: “The run service returned an invalid
page. Please retry.” The old suite also expects three headers, `limit=20`, and a
version filter on exact-run links. Those expectations describe the previous
page behavior.

The shared Makefile runs `npx playwright test --grep @workflow-validation` with
the root configuration, whose `testDir` is `./tests`. The shared entrypoint now
loads the updated 27-test module suite through one `require`. This fixes discovery
without changing CI configuration or another module's tests. The previous tests
are retained in that suite. The Ownership Gate still requires approval. The PR
is ready for review. This fix changes test discovery and documentation only;
the deployed application code and GPUaaS evidence remain applicable.

## RHOAI build column verification — 2026-11-12

Backend build 11 and frontend build 6 are deployed to GPUaaS with core `v2.0.99`.
All 157 run groups pass live API checks in the default execution order and both build orders.
All 11 verified dates match the 18 image documents. Missing builds sort last.
Next, Previous, reload, and Clear filters pass in the dashboard.
Verified builds match the single-line execution format, for example
`5 Nov 2026, 05:14:40`. UTC appears in the column headings only.

[Validation evidence](rhai-10567-build-validation.json).
[Deployment record](rhai-10567-dev-deployment.md).
[Default order](images/rhai-10567-build-default-gpuaas.jpg).
[Build descending](images/rhai-10567-build-descending-gpuaas.jpg).
[Build ascending](images/rhai-10567-build-ascending-gpuaas.jpg).

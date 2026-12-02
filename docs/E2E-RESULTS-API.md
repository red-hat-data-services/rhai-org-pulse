# E2E Results Publisher API

The Jenkins job decides which completed runs to publish. Create an Org Pulse API
token in Settings → API Tokens with only the `releases:e2e:write` scope. Send it
to the API server as `Authorization: Bearer tt_...`. The Jenkins API key used to
read Jenkins builds is a different credential and must not be sent to Org Pulse.

The first publisher call creates or replaces the base run. The analysis call
updates only the agent analysis, so it can arrive after the Jenkins result.
Both calls identify a run by the same Jenkins instance, full job path, and
build number. Retrying either call does not create a second run.

## Publish a completed run

`POST /api/modules/releases/build-health/runs`

```json
{
  "schemaVersion": 1,
  "jenkins": {
    "instance": "jenkins.example.com",
    "job": "components/dashboard/dashboard-e2e-tests",
    "buildNumber": 3424,
    "buildUrl": "https://jenkins.example.com/job/components/job/dashboard/job/dashboard-e2e-tests/3424/"
  },
  "reporting": { "stream": "rhoai-nightly" },
  "run": {
    "result": "SUCCESS",
    "displayName": "#3424",
    "startedAt": "2026-10-05T10:21:20.340Z",
    "completedAt": "2026-10-05T11:07:57.673Z",
    "durationMs": 2797333
  },
  "release": {
    "product": "RHOAI",
    "version": "3.6",
    "installedVersion": "3.6.0",
    "imageRef": "quay.io/rhoai/rhoai-fbc-fragment@sha256:example",
    "imageDigest": "sha256:example"
  },
  "environment": {
    "name": "GCP",
    "clusterName": "bvt-rhoai-gcp-20",
    "platform": "stage",
    "clusterType": "selfmanaged",
    "architecture": "amd64"
  },
  "tests": {
    "collectionState": "complete",
    "suiteCount": 1,
    "counts": { "passed": 52, "failed": 0, "skipped": 0 },
    "failedCases": [],
    "passedCases": [
      {
        "suite": "A user can view subscriptions and manage API keys on the Keys and Subscriptions page",
        "name": "Verify subscriptions tab and API keys",
        "status": "PASSED",
        "filePath": "packages/cypress/cypress/tests/e2e/maas/testApiKeys.cy.ts",
        "area": "maas",
        "tags": ["@Smoke", "@Dashboard", "@MaaS"]
      }
    ]
  }
}
```

`reporting.stream` is one of `odh-nightly`, `rhoai-nightly`, or `release`.
For a RHOAI stream, send the canonical release version, such as `3.6`, rather
than the `rhoai-nightly` matrix label. An ODH nightly run can set
`release.version` to `null`; it remains separate from version-filtered RHOAI
health. The publisher can omit `trigger`, `stages`, and `tests` when unavailable.
If a build fails before tests run, send its Jenkins result and omit `tests` or
send `tests.collectionState: "unavailable"` with null counts. Never replace
missing counts with zero.

Each entry in `tests.failedCases` and `tests.passedCases` may include source
metadata: `filePath` is the repository-relative Cypress spec path (at most 512
characters), `area` is the application area derived from the Cypress directory
or a stable tag (at most 80 characters), and `tags` preserves the Cypress tags
(at most 20 tags of 80 characters each). All three fields are optional and may
be `null`.

Passed-case details are optional. The API stores at most 500 passed cases per
run and sets `passedCasesTruncated` when the publisher sends more. The
`counts.passed` value remains authoritative. Reposting a run replaces both the
failed-case and passed-case lists rather than appending to them.

The response contains `status` (`created` or `updated`), `runKey`, and the
normalized version. Invalid data returns `400`; missing or invalid API token
returns `401`; a token without `releases:e2e:write` returns `403`.

## Publish agent analysis

`POST /api/modules/releases/build-health/runs/analysis`

```json
{
  "schemaVersion": 1,
  "jenkins": {
    "instance": "jenkins.example.com",
    "job": "components/dashboard/dashboard-e2e-tests",
    "buildNumber": 3424
  },
  "analysis": {
    "producedAt": "2026-10-05T11:20:00.000Z",
    "summary": "The model serving API failed during deployment.",
    "url": "https://jenkins.example.com/job/analysis/88/",
    "findings": [
      {
        "id": "serving-deployment",
        "category": "product-defect",
        "suggestedTeam": "Model Serving",
        "jiraIssue": "RHOAI-1234",
        "explanation": "Three failed cases share the same API error.",
        "failedCases": [
          { "suite": "model-serving", "name": "deploys a model" }
        ]
      }
    ]
  }
}
```

Analysis is stored with `source: "agent"` and
`reviewStatus: "unverified"`. A suggested team or Jira issue is not a
confirmed assignment. A later human triage workflow can record verified
conclusions separately. The analysis endpoint returns `404` if the base run
has not arrived yet; retry after publishing the run. A retry of the base run
preserves its agent analysis.

The full request schemas and responses are available in the Org Pulse OpenAPI
documentation at `/api/docs`.

## Browse retained builds

`GET /api/modules/releases/build-health/versions` lists each selectable group
and its `latestBuild` metadata: `runKey`, `buildNumber`, `completedAt`, and
`result`. These fields describe the latest retained build at the time of the
request, independent of the report's rolling window. The response contains no
full build or analysis data. Equal completion times are ordered by run key.
Each group also has an `unsupported` boolean. It is true only when current,
unambiguous Product Pages lifecycle data marks the RHOAI release unsupported;
an umbrella Red Hat AI release may establish this through an explicit,
matching RHOAI GA milestone. The group remains available through the API.
Unknown, failed, conflicting, or stale lifecycle data leaves this false. This
read requires the `releases:read` scope.

`GET /api/modules/releases/build-health/runs?version=stream%3Aodh-nightly&page=1`

The read endpoint requires the `releases:read` scope. `version` is a group key
from the versions endpoint; `page` is a positive, one-based integer and defaults
to 1. Results are ordered by completion time, newest first, with the run key as
a tie-breaker. Each response has `runs`, `total`, `page`, and `pageSize`; pages
contain up to 20 complete build records. A page beyond the end has an empty
`runs` array. The list includes all retained builds in the group, independently
of the report's time window. Storage retains at most 2,000 builds across all
groups.

## Try the publisher locally

Start the API with `npm run dev:server` (or `npm run dev:full`), then create a
local API token in Settings → API Tokens with only the `releases:e2e:write`
scope. Save that token in a private file and run the standalone Groovy
simulator:

```bash
ORG_PULSE_URL=http://127.0.0.1:3001 \
ORG_PULSE_API_TOKEN_FILE=/path/to/local-token \
groovy scripts/simulate-e2e-publisher.groovy
```

This needs a Groovy runtime and does not contact Jenkins. It posts a clearly
synthetic failed release run, posts unverified agent analysis, and retries the
base run to check idempotency. The default run key ends in `#900001`; override
it with `SIM_BUILD_NUMBER` to create another record. The saved record is in
local storage at `data/releases/build-health/runs.json`.

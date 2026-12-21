# Data File Formats

This document describes the JSON structure of all files stored in the `data/` directory (production) and `fixtures/` directory (demo mode). **Demo fixtures must always match production format** — see [Fixture Rules](#fixture-rules) below.

## Releases E2E Results — `data/releases/build-health/runs.json`

The E2E publisher stores completed Jenkins runs in a bounded `runs` array,
upserted by Jenkins instance, full job path, and build number. The top-level
file has `schemaVersion`, `updatedAt`, and `runs`. See the matching
[`fixtures/releases/build-health/runs.json`](../fixtures/releases/build-health/runs.json)
for complete example records and [E2E Results API](E2E-RESULTS-API.md) for
request bodies and authentication.

Each stored run contains `runKey`, `jenkins`, `reporting.stream`, `run`,
`release`, `environment`, `trigger`, `stages`, `tests`, `agentAnalysis`, and
`receivedAt`. The stream is `odh-nightly`, `rhoai-nightly`, or `release`.
RHOAI runs need a canonical `release.version`; ODH nightly can have no release
version. `release.installedVersion` and `release.imageDigest` preserve the
observed product version and catalog identity without changing the version
used for filtering. Missing test counts remain `null`, not zero.
Stored failed and passed cases can include optional, nullable `filePath`,
`area`, and `tags` source metadata for area-based triage.

The later analysis POST updates only `agentAnalysis` and preserves the base
run. Its `findings` can suggest a category, team, Jira issue, and related
failed test cases. The server marks it `reviewStatus: "unverified"`; machine
suggestions are not human-confirmed ownership. Retrying the base run keeps
the latest analysis. At most 2,000 runs, 50 failed cases, and 500 passed cases
per run are kept.

The Dashboard E2E Build Health report groups ODH nightly runs separately and groups RHOAI runs by release version. It reports rolling success rates and daily trends from stored completed runs, including unsuccessful runs. Missing environment names are shown as unknown.

## Build Health Lifecycle — `data/releases/build-health/lifecycle.json`

The Product Pages lifecycle refresh stores a separate snapshot from the release
registry. `sources` contains one entry per queried product shortname, with
`shortname`, `status` (`ok` or `failed`), `fetchedAt` (the last successful
fetch or null), and `releases`. Each release has the Product Pages `name`,
numeric lifecycle `phase` or null, and `canceled` boolean or null. Failed
sources retain their last successful data and timestamp, but are not used to
hide streams. See the matching
[`fixtures/releases/build-health/lifecycle.json`](../fixtures/releases/build-health/lifecycle.json).
Each release also retains its `milestones` as name and draft pairs, or null
when Product Pages did not provide usable milestone data. An umbrella Red Hat
AI release can identify a RHOAI GA release through a matching, explicit
RHOAI GA release milestone; its lifecycle phase then applies to that release.

The report hides RHOAI streams only when an unambiguous matching lifecycle
phase is 1000 (unsupported). A patch without its own entry can inherit its
major/minor release's status; early-access entries remain separate from GA.
Unknown, conflicting, failed, or more than seven-day-old data leaves streams
visible. This snapshot is refreshed daily and does not alter registry states.

## Jira Autofix — `data/ai-impact/autofix-data.json`

The Autofix snapshot keeps the existing `issues` pipeline-labeled cohort and
adds `policyEligibleIssues`, the gross Bug cohort returned by the separate
policy query. The gross query excludes CVE summary or label markers and
embargoed issues. It does not exclude closed status or mutable opt-out labels.
`currentPolicyEligibleIssues` is a separate current non-excluded snapshot that
removes current `no-autofix`, `auto-created`, and `CVE` labels. It is a
diagnostic snapshot, not a historical eligibility denominator.

`metrics.stageFunnel` reports eligible, analyzed, PR proposed, PR merged,
abandonment, and conversions. Its `authoritative` flag is true only when
canonical immutable events from the AIPCC-31384 Autofix outcome contract are
available. Jira label and Forge-link fallbacks are explicitly non-authoritative.

## Person Metrics — `data/people/{name}.json`

Filename is the person's display name lowercased with non-alphanumeric chars replaced by `_`.

```json
{
  "jiraDisplayName": "Alice Smith",
  "jiraAccountId": "5e41b8c03df51b0c937390ec",
  "fetchedAt": "2026-03-27T06:02:05.213Z",
  "lookbackDays": 365,
  "resolved": {
    "count": 54,
    "storyPoints": 139,
    "issues": [
      {
        "key": "PROJ-1234",
        "summary": "Fix login bug",
        "status": "Resolved",
        "resolution": "Done",
        "storyPoints": 3,
        "resolutionDate": "2026-03-26T18:40:28.603+0000",
        "cycleTimeDays": 4.5
      }
    ]
  },
  "inProgress": {
    "count": 1,
    "storyPoints": 1,
    "issues": [
      {
        "key": "PROJ-5678",
        "summary": "Add feature",
        "status": "In Progress",
        "storyPoints": 1,
        "resolutionDate": null
      }
    ]
  },
  "cycleTime": {
    "avgDays": 8.6,
    "medianDays": 2.4
  }
}
```

**Notes:**
- `resolution` is the Jira resolution name (e.g., `"Done"`, `"Fixed"`) or `null` for unresolved issues. Issues with no-work resolutions (`"Won't Do"`, `"Obsolete"`, `"Duplicate"`, `"Cannot Reproduce"`) are excluded from resolved metrics at fetch time.
- `resolutionDate` uses ISO 8601 with timezone offset (e.g., `"2026-02-26T08:23:28.000+0000"`), NOT simple `YYYY-MM-DD`
- `lookbackDays` is currently 365 for most users but may vary
- `cycleTimeDays` on individual issues can be fractional

## GitHub Contributions — `data/github-contributions.json`

```json
{
  "users": {
    "username": {
      "totalContributions": 215,
      "months": {
        "2025-03": 11,
        "2025-04": 6,
        "2026-01": 27
      },
      "fetchedAt": "2026-03-27T06:03:48.669Z",
      "username": "username"
    }
  }
}
```

## GitHub History — `data/github-history.json`

```json
{
  "users": {
    "username": {
      "months": {
        "2025-03": 11,
        "2025-04": 6,
        "2026-01": 27
      },
      "fetchedAt": "2026-03-27T06:03:48.669Z"
    }
  }
}
```

**Important:** Monthly data is nested under a `months` key, NOT flat on the user object.

## GitLab Contributions — `data/gitlab-contributions.json`

```json
{
  "users": {
    "username": {
      "totalContributions": 42,
      "months": {
        "2025-12": 10,
        "2026-01": 15
      },
      "fetchedAt": "2026-03-27T06:01:19.791Z",
      "source": "graphql",
      "username": "username",
      "instances": [
        { "baseUrl": "https://gitlab.com", "label": "GitLab.com", "contributions": 20 },
        { "baseUrl": "https://gitlab.internal.example.com", "label": "Internal", "contributions": 22 }
      ]
    }
  }
}
```

## GitLab History — `data/gitlab-history.json`

```json
{
  "users": {
    "username": {
      "months": {
        "2025-12": 10,
        "2026-01": 15
      },
      "fetchedAt": "2026-03-27T06:01:19.791Z"
    }
  }
}
```

**Important:** Same nested `months` structure as GitHub history.

**Note on `source` field:** In `gitlab-contributions.json`, the `source` field indicates the API used to fetch the data. Currently the only value is `"graphql"` (GitLab GraphQL API).

**Note on `instances` field:** When multi-instance GitLab is configured, each user's entry includes an `instances` array showing per-instance contribution breakdowns. Users with no contributions on a given instance will not have that instance listed. Legacy data without `instances` is treated as a single default gitlab.com instance by the frontend.

## Site Config — `data/site-config.json`

Platform-level configuration for the site. Created when an admin saves settings in Settings > General.

```json
{
  "titlePrefix": "AI Engineering",
  "authEmailDomain": "cluster.local"
}
```

**Notes:**
- `titlePrefix` is a string (max 100 characters). When non-empty, it's shown as a subtitle in the sidebar and prepended to the page title.
- `authEmailDomain` is a string (max 253 characters, valid RFC 1123 domain). When set, role assignments normalize emails to this domain so that LDAP-provided emails (e.g. `user@redhat.com`) match OAuth proxy emails (e.g. `user@cluster.local`). Can also be set via the `AUTH_EMAIL_DOMAIN` env var, which takes precedence.
- If this file doesn't exist, both fields default to `""` (empty string).

## Messages — `data/messages.json`

Admin-created announcements stored as a JSON array. Merged with computed provider messages at `GET /api/messages`.

```json
[
  {
    "id": "admin:1717200000000",
    "type": "info",
    "text": "Scheduled maintenance on Saturday 10 AM - 12 PM UTC.",
    "link": {
      "label": "Details",
      "href": "https://status.example.com"
    }
  }
]
```

**Notes:**
- `id` is auto-generated as `admin:<timestamp>` on creation.
- `type` is one of: `"warning"`, `"info"`, `"error"`. Determines banner color in the UI.
- `text` is a plain-text string (no HTML or markdown).
- `link` is either `null` or an object with non-empty `label` and `href` strings. `href` must be an `http(s)://` or `#` URL (no `javascript:` or `data:` URIs).
- Created on first `POST /api/admin/messages`. Lives in the PVC-mounted `data/` directory.
- No update API — to change a message, delete and re-create it.

## Roster Sync Config — `data/team-data/config.json`

Stores the consolidated configuration for automated roster building (merged from the former `roster-sync-config.json` and IPA config). Managed via the Settings UI and the `POST /api/admin/roster-sync/config` endpoint.

```json
{
  "orgRoots": [
    { "uid": "jsmith", "displayName": "Jane Smith" }
  ],
  "googleSheetId": "1ABCdef...",
  "sheetNames": ["Sheet1", "Sheet2"],
  "githubOrgs": ["my-org"],
  "gitlabGroups": ["my-group"],
  "gitlabInstances": [
    {
      "label": "GitLab.com",
      "baseUrl": "https://gitlab.com",
      "tokenEnvVar": "GITLAB_TOKEN",
      "groups": ["my-group"],
      "excludeGroups": ["redhat/rhel-ai/core/mirrors"]
    }
  ],
  "teamStructure": {
    "nameColumn": "Name",
    "teamGroupingColumn": "Team",
    "customFields": [
      {
        "key": "focus_area",
        "columnLabel": "Focus Area",
        "displayLabel": "Focus Area",
        "visible": true,
        "primaryDisplay": false
      }
    ]
  },
  "teamDataSource": "sheets",
  "gracePeriodDays": 30,
  "autoSync": { "enabled": false, "intervalHours": 24 },
  "lastSyncAt": "2026-03-27T06:00:00.000Z",
  "lastSyncStatus": "success",
  "lastSyncError": null,
  "ldapFields": {
    "discovered": ["rhatRnDComponent", "rhatSubproduct", "rhatJobRole"],
    "discoveredAt": "2026-06-18T12:00:00.000Z",
    "enabled": [
      { "attribute": "rhatRnDComponent", "label": "Business Unit" }
    ]
  },
  "_migratedFrom": "roster-sync-config.json"
}
```

**Notes:**
- `orgRoots` is required (at least one). Each entry needs `uid` and `displayName`. UIDs must match `/^[a-zA-Z0-9._-]+$/`.
- `googleSheetId`, `sheetNames`, `githubOrgs`, `gitlabGroups`, `gitlabInstances` are optional (default to `null` or `[]`).
- `gitlabInstances` is the preferred way to configure GitLab instances. Legacy `gitlabGroups` is auto-migrated to `gitlabInstances` on first load. Each instance has `label`, `baseUrl` (must start with `https://`), `tokenEnvVar` (name of env var holding the token), `groups` (array of group paths), and optional `excludeGroups` (array of group paths to skip when fetching contributions, e.g., mirror repositories).
- `teamStructure` replaces legacy `fieldMapping`/`customFields` via an in-memory migration on load.
- `customFields` supports up to 20 entries. At most one can have `primaryDisplay: true`.
- `gracePeriodDays` controls how long inactive people are retained before purging (default 30).
- `autoSync` controls the automatic sync scheduler (default disabled).
- `lastSyncAt`, `lastSyncStatus`, `lastSyncError` are auto-populated during sync runs.
- `teamDataSource` controls where team structure data lives: `"sheets"` (default, Google Sheets enrichment) or `"in-app"` (managed via the Team Structure Management UI). When `"in-app"`, Sheets Phase 2 enrichment is skipped during sync.
- `ldapFields` configures admin-managed LDAP attribute discovery and sync. `discovered` is the cached list of all available LDAP attributes from the last schema query (populated via `POST /api/admin/roster-sync/ldap-discover`). `enabled` is the admin-selected subset with display labels (max 20). Attributes already in the hardcoded base set (`LDAP_ATTRS`) are rejected. Empty or missing `ldapFields` means no extra LDAP attributes are synced (backward compatible).
- `_migratedFrom` is set to `"roster-sync-config.json"` after one-time migration from the legacy config file. The old file is never deleted (rollback safety net).

## Sync Log — `data/team-data/sync-log.json`

Written after each consolidated sync run. Contains the result of the most recent sync.

```json
{
  "completedAt": "2026-03-27T06:00:12.345Z",
  "status": "success",
  "duration": 12345,
  "stats": {
    "totalPeople": 42,
    "active": 40,
    "inactive": 2,
    "newlyAdded": 3,
    "reactivated": 0,
    "changed": 5,
    "sheetsEnriched": 38,
    "githubInferred": 2,
    "gitlabInferred": 1
  },
  "coverage": { "github": 0.85, "gitlab": 0.78 }
}
```

**Notes:**
- On error, the log contains `status: "error"`, `message`, `duration`, and `completedAt` — no `stats` or `coverage`.
- Overwritten on each sync run (not appended).

## Module State — `data/modules-state.json`

Tracks which modules are enabled or disabled. Managed via `POST /api/admin/modules/:slug/enable` and `POST /api/admin/modules/:slug/disable`.

```json
{
  "team-tracker": true,
  "hello": false
}
```

**Notes:**
- Keys are module slugs, values are booleans.
- An empty object `{}` is valid — modules fall back to their `defaultEnabled` value from `module.json`.
- Created on first module enable/disable action; may not exist on fresh deployments.
- At startup, required dependencies are auto-enabled via `reconcileStartupState()`.
- The demo fixture explicitly enables modules exercised by integration tests,
  including modules that are disabled by default in unconfigured deployments.

## Snapshots — `data/snapshots/{sanitized-teamKey}/{YYYY-MM-DD}.json`

Team key is sanitized: `::` becomes `--`, special chars become `_`. The filename date is the period end date.

```json
{
  "periodStart": "2026-01-01",
  "periodEnd": "2026-02-01",
  "generatedAt": "2026-03-26T15:19:47.360Z",
  "team": {
    "resolvedCount": 42,
    "resolvedPoints": 85,
    "avgCycleTimeDays": 4.2,
    "githubContributions": 350,
    "gitlabContributions": 120
  },
  "members": {
    "Alice Smith": {
      "resolvedCount": 10,
      "resolvedPoints": 25,
      "avgCycleTimeDays": 3.5,
      "githubContributions": 72,
      "gitlabContributions": 18,
      "hasGithub": true,
      "hasGitlab": true
    }
  }
}
```

## Jira Name Map — `data/jira-name-map.json`

```json
{
  "Alice Smith": {
    "accountId": "5e41b8c03df51b0c937390ec",
    "displayName": "Alice Smith"
  }
}
```

## People Registry — `data/team-data/registry.json`

The single source of truth for all people data. Built by the consolidated sync pipeline (`shared/server/roster-sync/consolidated-sync.js`) which combines LDAP traversal, Google Sheets enrichment, username inference, and lifecycle tracking.

```json
{
  "meta": {
    "generatedAt": "2026-03-27T06:00:00.000Z",
    "provider": "ipa",
    "orgRoots": ["jsmith"],
    "vp": { "name": "VP Name", "uid": "vpuid" }
  },
  "people": {
    "jsmith": {
      "uid": "jsmith",
      "name": "Jane Smith",
      "email": "jsmith@example.com",
      "title": "Engineering Manager",
      "managerUid": "vpuid",
      "orgRoot": "jsmith",
      "orgType": "engineering",
      "github": { "username": "janesmith", "source": "ldap" },
      "gitlab": { "username": "janesmith", "source": "ldap" },
      "status": "active",
      "firstSeenAt": "2026-01-01T00:00:00.000Z",
      "lastSeenAt": "2026-03-27T06:00:00.000Z",
      "inactiveSince": null,
      "jiraTeam": "Platform",
      "specialty": "backend",
      "teamIds": ["team_a1b2c3"],
      "_appFields": { "field_x1y2z3": "backend" },
      "ldapExtra": { "rhatRnDComponent": "Enablement", "rhatSubproduct": "Red Hat OpenShift AI" }
    }
  }
}
```

**Notes:**
- `people` is a flat `{ uid: person }` map with structured `github`/`gitlab` fields and lifecycle tracking (`status`, `firstSeenAt`, `lastSeenAt`, `inactiveSince`).
- `orgType` is `"engineering"` (default) or `"auxiliary"` for non-engineering people (e.g., product managers, designers). Entries without `orgType` are treated as `"engineering"` for backward compatibility.
- `orgRoot` for auxiliary people uses the sentinel value `"_auxiliary"`. This keeps them out of the engineering org tree while satisfying the `orgRoot` field requirement.
- Auxiliary people are excluded from GitHub/GitLab coverage statistics (`computeCoverage()`) and from the legacy roster shape (`readRosterFull()` filters out the `_auxiliary` org bucket).
- `readRosterFull()` in `shared/server/roster.js` transforms this into the legacy `{ orgs: { key: { leader, members } } }` format for backward compatibility with `deriveRoster()` and downstream consumers.
- Leaders are identified by matching a person's `uid` against the configured `orgRoots[].uid` values.
- Enrichment fields from Google Sheets (`_teamGrouping`, `specialty`, `jiraTeam`, etc.) are stored as top-level fields on person records.
- `teamIds` is an array of team IDs (e.g., `["team_a1b2c3"]`) linking the person to in-app managed teams. Defaults to `[]`. Only used when `teamDataSource` is `"in-app"`.
- `_appFields` is an object mapping field definition IDs to values. Values are strings for single-value fields, or arrays of strings for multi-value fields (e.g., `{ "field_x1y2z3": "backend", "field_mv0001": ["Python", "Go"] }`). Stores person-level custom field values managed in-app. The `_` prefix ensures it is not overwritten by Sheets enrichment during sync.
- `ldapExtra` is an optional object containing admin-enabled LDAP attributes beyond the hardcoded base set. Keys are LDAP attribute names (e.g., `rhatRnDComponent`), values are strings or arrays for multi-value attributes. Only present when admin has enabled extra LDAP fields via Settings > LDAP Fields. Populated during roster sync; cleared when all extra fields are disabled.

**Derived roster API response (`GET /api/roster`):**
- When multiple org roots share the same explicitly-configured `displayName` in config, `deriveRoster()` merges them into a single org entry.
- The merged org's `key` is the alphabetically-first root UID among the merged roots.
- Merged orgs include a `mergedKeys` array (sorted alphabetically) listing all root UIDs that were combined.
- Non-merged orgs do not have a `mergedKeys` field.

## Allowlist — `data/allowlist.json`

```json
["user1@example.com", "user2@example.com"]
```

## Teams — `data/team-data/teams.json`

Stores all in-app managed teams. Created when `teamDataSource` is set to `"in-app"` and teams are created via the Team Structure Management UI or migration.

```json
{
  "teams": {
    "team_a1b2c3": {
      "id": "team_a1b2c3",
      "name": "Platform",
      "orgKey": "achen",
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com",
      "description": "Owns the **core platform services** and developer experience.",
      "metadata": {
        "field_g7h8i9": "Pat Manager"
      },
      "boards": [
        { "url": "https://redhat.atlassian.net/jira/software/c/projects/RHOAIENG/boards/1103", "name": "RHOAIENG - Platform" },
        { "url": "https://redhat.atlassian.net/jira/software/c/projects/RHOAIENG/boards/1200", "name": "" }
      ]
    }
  }
}
```

**Notes:**
- `teams` is a `{ teamId: team }` map.
- Team IDs follow the pattern `team_` + 6 hex characters (e.g., `team_a1b2c3`), generated via `crypto.randomBytes(3)`.
- `orgKey` links the team to an org root UID.
- `description` is an optional Markdown string (max 2000 chars) describing the team's mission or scope. `null` when not set.
- `metadata` stores team-level custom field values, keyed by field definition ID. Empty object `{}` when no team fields are set.
- `createdBy` is the email of the user who created the team.
- `boards` is an array of `{ url, name }` objects representing user-managed Jira board links. `url` is required (non-empty string), `name` is optional (empty string means no display name set). Defaults to `[]` on new teams. Populated during Sheets-to-In-App migration from `teams-metadata.json` board data.

**Note:** Sprint tracking boards (`sprint-data/teams.json`) and team record boards (`team-data/teams.json[].boards`) are separate data stores with different lifecycles. Sprint tracking boards are auto-discovered from Jira and include sprint-specific metadata (filters, staleness). Team record boards are user-managed URLs. A future enhancement may link these two systems.

## Allocation Data — `data/allocation/`

> **Provided by the `platform/allocation/` extension.** Allocation was removed
> from `@org-pulse/core` in v2.0.61; this consumer re-homes it as a
> self-contained platform extension (see `docs/PLATFORM.md` → Allocation). Core
> itself writes no allocation data.

Sprint allocation data is stored under `data/allocation/` with an `allocation/` storage prefix. Key files:

- `allocation/sprints/{sprintId}.json` — Per-sprint issue classification data
- `allocation/summaries/{teamKey}.json` — Aggregated team allocation summary
- `allocation/org/{orgKey}.json` — Org-level allocation summary

Sprint data files include a `strategyId` field that records which allocation strategy was used for classification. When the strategy changes (different `id` in `platform/allocation/manifest.json`'s `strategy` block), cached closed sprint data is invalidated and re-classified on next refresh.

```json
{
  "sprintId": 12345,
  "sprintName": "Sprint 42",
  "strategyId": "ai-eng-40-40-20",
  "summary": {
    "totalPoints": 100,
    "totalCount": 20,
    "buckets": {
      "tech-debt-quality": { "points": 40, "count": 8, "completedPoints": 30, "completedCount": 6 },
      "new-features": { "points": 40, "count": 8, "completedPoints": 35, "completedCount": 7 },
      "uncategorized": { "points": 20, "count": 4, "completedPoints": 10, "completedCount": 2 }
    }
  }
}
```

Bucket keys are dynamic — they come from the active allocation strategy's `categories[].key` values plus a built-in `uncategorized` key. When the `platform/allocation/` extension is absent, allocation features are hidden and no data is written.

## Field Definitions — `data/team-data/field-definitions.json`

Stores custom field definitions for person-level and team-level fields. Created when `teamDataSource` is set to `"in-app"` and fields are defined via the Field Definitions UI or migration.

```json
{
  "personFields": [
    {
      "id": "field_x1y2z3",
      "label": "Focus Area",
      "type": "free-text",
      "multiValue": false,
      "required": false,
      "visible": true,
      "primaryDisplay": true,
      "allowedValues": null,
      "optionsRef": null,
      "deleted": false,
      "order": 0,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ],
  "teamFields": [
    {
      "id": "field_g7h8i9",
      "label": "Product Manager",
      "type": "person-reference-linked",
      "multiValue": false,
      "required": false,
      "visible": true,
      "primaryDisplay": false,
      "allowedValues": null,
      "optionsRef": null,
      "deleted": false,
      "order": 0,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ]
}
```

**Notes:**
- `personFields` and `teamFields` are arrays sorted by `order`.
- Field IDs follow the pattern `field_` + 6 hex characters (e.g., `field_x1y2z3`).
- `type` is one of: `"free-text"`, `"constrained"`, `"person-reference-linked"`.
- `multiValue` is a boolean. When `true`, the field accepts an array of values. Valid for all field types (`constrained`, `free-text`, `person-reference-linked`). Defaults to `false`.
- `deleted` supports soft-delete — deleted fields are hidden from the UI but values are preserved.
- `allowedValues` is an array of strings for `constrained` fields (the set of selectable options), or `null` for other field types. Maximum 100 items, each up to 200 characters. When `optionsRef` is set, `allowedValues` is `null` in storage and resolved at runtime from the referenced field option set.
- `optionsRef` is an optional string referencing a named field option set (e.g., `"components"`). When set, the field's allowed values are sourced dynamically from `data/team-data/field-options/<optionsRef>.json` instead of from the static `allowedValues` array. The `GET /structure/field-definitions` API response resolves `optionsRef` fields by injecting the option values into `allowedValues` (with a `_resolvedFromOptions: true` flag). Defaults to `null`.
- At most one person field can have `primaryDisplay: true`.

## Field Options — `data/team-data/field-options/<name>.json`

Each field option set is a separate JSON file, identified by name. Used by field definitions with `optionsRef` to source allowed values dynamically.

```json
{
  "name": "components",
  "label": "Components",
  "values": [
    "Data Pipelines",
    "Infrastructure Services",
    "ML Models",
    "Platform Core",
    "Platform Dashboard"
  ],
  "updatedAt": "2026-04-29T12:00:00Z",
  "updatedBy": "admin@example.com",
  "migrationDone": true,
  "migratedAt": "2026-04-29T12:00:00Z",
  "migratedBy": "admin@example.com"
}
```

**Notes:**
- `name` is the stable identifier referenced by `optionsRef` on field definitions (e.g., `"components"`).
- `label` is the human-readable name shown in the Manage UI.
- `values` is an ordered array of valid entries. Maximum 500 items, each up to 200 characters. Values are deduplicated and sorted alphabetically on write.
- `updatedAt` and `updatedBy` track the last modification.
- `migrationDone`, `migratedAt`, `migratedBy` are set by the component model migration to prevent re-running. Only present on the "components" option set after migration.

## Field Exceptions — `data/team-data/field-exceptions.json`

Per-field exceptions that exclude specific fields from completeness checks for individual people or teams. Centrally managed — expected volume is low (tens to hundreds).

```json
{
  "version": 1,
  "exceptions": [
    {
      "id": "fex_a1b2c3d4",
      "entityType": "person",
      "entityId": "jsmith",
      "fieldId": "field_dept_id",
      "reason": "Contractor — department not applicable",
      "createdAt": "2026-05-20T14:00:00.000Z",
      "createdBy": "admin@example.com"
    },
    {
      "id": "fex_i9j0k1l2",
      "entityType": "team",
      "entityId": "team_def456",
      "fieldId": "__boards__",
      "reason": "Infrastructure team — no Jira boards",
      "createdAt": "2026-05-20T16:00:00.000Z",
      "createdBy": "admin@example.com"
    }
  ]
}
```

**Notes:**
- `id` format: `fex_` prefix + 8 hex chars.
- `entityType` is `"person"` or `"team"`.
- `entityId` is a person UID (registry key) or team ID.
- `fieldId` references a field from `field-definitions.json`, or the reserved sentinel `__boards__` (valid only with `entityType: "team"`) for teams that intentionally have no Jira boards.
- Uniqueness: one exception per `(entityType, entityId, fieldId)` tuple. Duplicate creates update the reason (upsert).
- If the file does not exist, the system treats it as zero exceptions.
- Excepted fields are excluded from completeness counts in the message provider and Data Quality/Manager Dashboard UIs, but remain visible with an "Exception" badge.

## Audit Log — `data/audit-log.json`

Append-only log of team structure management actions. Entries are added by team, field, and migration operations.

```json
{
  "entries": [
    {
      "id": "evt_demo0001",
      "timestamp": "2026-01-15T10:00:00.000Z",
      "actor": "admin@example.com",
      "action": "team.create",
      "entityType": "team",
      "entityId": "team_a1b2c3",
      "entityLabel": "Platform",
      "field": null,
      "oldValue": null,
      "newValue": null,
      "detail": "Created team \"Platform\" in org achen"
    }
  ],
  "maxEntries": 10000
}
```

**Notes:**
- `entries` is ordered newest-first (prepended). Capped at `maxEntries` (10,000) — oldest entries are trimmed.
- `action` values include: `team.create`, `team.rename`, `team.delete`, `team.boards.update`, `person.team.assign`, `person.team.unassign`, `person.fields.update`, `team.fields.update`, `field.create`, `field.update`, `field.delete`, `field.reorder`, `migration.sheets_to_inapp`, `field-options.add`, `field-options.replace`, `field-options.remove`, `migration.field-to-options`, `field-exception.create`, `field-exception.update`, `field-exception.remove`.
- `entityType` is one of: `"team"`, `"person"`, `"field"`, `"system"`, `"field-options"`, `"field-exception"`, `"migration"`.
- `field`, `oldValue`, `newValue` are used for change-tracking (e.g., rename, field value updates). `null` when not applicable.
- `detail` is a human-readable summary of the action.

---

## AI Impact — RFE Data (`data/ai-impact/rfe-data.json`)

Cached RFE issues fetched from Jira. The module's primary data file.

```json
{
  "fetchedAt": "2026-03-30T12:00:00Z",
  "issues": [
    {
      "key": "RHAIRFE-1234",
      "summary": "Implement real-time collaboration features",
      "status": "In Progress",
      "priority": "High",
      "created": "2026-03-25T10:00:00Z",
      "createdLabelDate": "2026-03-26T14:30:00.000+0000",
      "revisedLabelDate": "2026-03-27T09:15:00.000+0000",
      "creator": "schen",
      "creatorDisplayName": "Sarah Chen",
      "components": ["Platform Core", "ML Models"],
      "labels": ["rfe-creator-auto-created", "rfe-creator-auto-revised", "customer-request"],
      "aiInvolvement": "both",
      "linkedFeature": {
        "key": "RHAISTRAT-567",
        "summary": "Strat: Real-time collaboration",
        "status": "In Progress",
        "fixVersions": ["RHOAI 2.16"]
      }
    }
  ]
}
```

**Notes:**
- `aiInvolvement` is one of: `"both"`, `"created"`, `"revised"`, `"none"` — derived from exact label matching at fetch time
- `createdLabelDate`: ISO timestamp of the most recent changelog addition of the created label. Set only when `aiInvolvement` is `"created"` or `"both"`. Falls back to `created` if the label was present since issue creation (no changelog entry). `null` when the created label is not present.
- `revisedLabelDate`: ISO timestamp of the most recent changelog addition of the revised label. Same logic as `createdLabelDate`. `null` when the revised label is not present.
- `needsAttentionSince`: ISO timestamp of the most recent changelog addition of `rfe-creator-needs-attention`. Falls back to `created` when the label is present but has no changelog entry. `null` when the label is not currently on the issue. Used by the frontend to calculate how long an item has been in a needs-revision or passed-with-caveats state, independent of pipeline run frequency.
- `rubricPassSince`: ISO timestamp of the most recent changelog addition of `rfe-creator-autofix-rubric-pass`. Falls back to `created` when the label is present but has no changelog entry. `null` when the label is not currently on the issue. Used by the frontend to calculate how long an item has been in a ready-to-advance or queued-for-pipeline state.
- `components` is an array of Jira component names (strings). Empty array if the issue has no components.
- `linkedFeature` is resolved from Jira issue links (type = "Cloners", outward to RHAISTRAT project). Can be `null` if no link exists.
- `labels` is the raw Jira label array, preserved for reference

## AI Impact — RFE Metrics API Response (`GET /api/modules/ai-impact/rfe-data`)

The `/rfe-data` endpoint returns computed metrics alongside the cached issue list. The `pipelineFriction` object surfaces friction signals from Jira pipeline labels that are already present on every issue.

```json
{
  "pipelineFriction": {
    "needsAttentionPct": 18,
    "needsAttentionChange": 3,
    "needsAttentionTrend": "worsening",
    "feasibilityBlockedPct": 9,
    "feasibilityBlockedChange": -2,
    "feasibilityBlockedTrend": "improving"
  }
}
```

**Fields:**
- `needsAttentionPct`: % of AI-touched RFEs in the selected window with label `rfe-creator-needs-attention`
- `needsAttentionChange`: percentage-point change vs the prior period (positive = more friction)
- `needsAttentionTrend`: `"improving"` | `"stable"` | `"worsening"` — based on `trendThresholdPp` config (default 2pp); lower is improving for friction metrics
- `feasibilityBlockedPct`: % of AI-touched RFEs with `rfe-creator-feasibility-fail` **or** `rfe-creator-feasibility-unknown` (each issue counted once)
- `feasibilityBlockedChange`: pp change vs prior period
- `feasibilityBlockedTrend`: same trend classification as above

**Denominator:** AI-touched RFEs only (`aiInvolvement !== 'none'`), filtered by `issue.created` within the time window. Manual RFEs the pipeline never processed are excluded.

**UI:** `needsAttentionPct` / `needsAttentionChange` render as sub-text under the "Created with AI" tile; `feasibilityBlockedPct` / `feasibilityBlockedChange` under "Revised with AI".

## AI Impact — Assessments (`data/ai-impact/assessments.json`)

Quality assessment data pushed from the rfe-quality-dashboard CI pipeline. Stores the latest assessment and score history for each RFE.

```json
{
  "lastSyncedAt": "2026-04-19T12:00:00Z",
  "totalAssessed": 1630,
  "assessments": {
    "RHAIRFE-123": {
      "latest": {
        "scores": { "what": 2, "why": 1, "how": 2, "task": 1, "size": 2 },
        "total": 8,
        "passFail": "PASS",
        "antiPatterns": ["WHY Void"],
        "criterionNotes": {
          "what": "...", "why": "...", "how": "...", "task": "...", "size": "..."
        },
        "verdict": "One-sentence summary.",
        "feedback": "Actionable markdown.",
        "assessedAt": "2026-04-19T12:00:00Z"
      },
      "history": [
        {
          "total": 5,
          "passFail": "FAIL",
          "scores": { "what": 1, "why": 0, "how": 1, "task": 1, "size": 2 },
          "assessedAt": "2026-04-12T12:00:00Z"
        }
      ]
    }
  }
}
```

**Notes:**
- `latest` contains the full assessment (scores, notes, verdict, feedback). Used by list, detail, and chart views.
- `history` contains prior assessments with a trimmed payload (only `scores`, `total`, `passFail`, `assessedAt`). Full notes are only kept in `latest` to control file size.
- History is sorted newest-first, capped at 20 entries per RFE (`MAX_HISTORY`). When the cap is reached, only entries newer than the oldest existing entry are accepted; older entries are discarded without insertion.
- `lastSyncedAt` and `totalAssessed` are updated on every write (PUT single or POST bulk).
- `scores`: each criterion (`what`, `why`, `how`, `task`, `size`) is an integer 0-2. `total` is the sum (0-10).
- `passFail` is `"PASS"` or `"FAIL"` (enum only; no server-side threshold validation).
- Upsert is idempotent: if `latest.assessedAt` matches the incoming `assessedAt`, the write is skipped and the endpoint returns `"unchanged"`.
- The file is written atomically (write-to-temp-then-rename) to prevent corruption from mid-write crashes.
- On DELETE, the file is written as `{ "lastSyncedAt": null, "totalAssessed": 0, "assessments": {} }` (never `null`).

## AI Impact — Feature Decomposer (`data/ai-impact/decomposer.json`)

Epic-decomposition results pushed from the **epic-decomposer pipeline**
(`gitlab.com/redhat/rhel-ai/agentic-ci/epic-decomposer-results` →
`epic-decomposer-dashboard`). The dashboard's `generate-dashboard.py` emits a
canonical `data.json` that feeds both the GitLab-Pages dashboard and Org Pulse.
The pipeline **pushes the whole `data.json`** to Org Pulse (single-document
snapshot per run, not a per-item bulk array); Org Pulse stores a **subset** of
it — the dashboard remains the full-fidelity consumer.

### Canonical `data.json` contract (dashboard superset — what the pipeline pushes)

```json
{
  "schema_version": "1.0",
  "generated_at": "2026-07-24T00:00:00Z",
  "source": { "data_dir": "…", "pipeline_id": "", "commit_sha": "" },
  "signal_names": ["change_specificity", "pattern_precedent", "…"],
  "investigation_signal_names": ["question_specificity", "…"],
  "counts": { "runs": 9, "strategies": 25 },
  "runs": [
    {
      "run_id": "2026-07-22T18-49-17Z", "started": "…", "completed": "…",
      "duration_minutes": 10.7, "batch_size": 50,
      "total": 2, "passed": 2, "failed": 0, "errors": 0,
      "avg_score": 14, "score_max": 14, "submitted_epics": 9,
      "results": [{ "strat_id": "RHAISTRAT-1", "status": "passed", "epic_count": 4, "score": 14 }]
    }
  ],
  "strategies": {
    "RHAISTRAT-1": {
      "strat_id": "RHAISTRAT-1", "title": "…", "priority": "Major",
      "labels": ["…"], "epic_count": 4, "critical_path_length": 3, "revised": true,
      "mermaid_dag": "graph TD…",
      "review": { "score": 14, "pass": true, "recommendation": "accept", "issues": [], "error": null },
      "epics": [
        {
          "epic_id": "RHAISTRAT-1-E001", "title": "…", "type": "Implementation",
          "implementation_type": "standard", "priority": "P0", "component": "MLflow",
          "team": "…", "dependencies": [], "ai_implementability": "High",
          "ai_implementability_score": 2, "ai_signals": { "change_specificity": 1 },
          "investigation_signals": {}, "jira_key": "RHAI-137", "branch": null
        }
      ],
      "run_history": [{ "run_id": "…", "score": 14, "status": "passed", "epic_count": 2 }]
    }
  },
  "aggregates": {
    "unique_strategies": 25, "total_epics": 132, "pass_rate": 96,
    "avg_score_normalized": 98.3, "avg_epics_per_strategy": 5.5, "avg_critical_path": 3.2,
    "investigation_epic_count": 7, "strats_with_investigations": 7,
    "failed_strategies": 1, "recovered_strategies": 5,
    "failed_ids": ["RHAISTRAT-1939"], "recovered_ids": ["…"],
    "implementability_distribution": { "High": 111, "Medium": 17, "Low": 4 },
    "type_distribution": { "Implementation": 124, "Investigation": 8 },
    "priority_distribution": { "P0": 49, "P1": 26, "P2": 14 },
    "component_distribution": { "MLflow": 21, "…": 0 },
    "signal_aggregates": { "change_specificity": { "pos": 59, "zero": 21, "neg": 1 } },
    "criterion_failure_counts": {}, "severity_counts": { "critical": 1, "major": 0, "minor": 5 }
  },
  "epic_bodies": { "RHAISTRAT-1-E001": "# markdown body…" }
}
```

### Stored Pulse subset (`data/ai-impact/decomposer.json`)

Org Pulse validates the envelope leniently (`runs` array, `strategies` object,
`aggregates` object; extra fields tolerated) and projects to this subset —
dropping `epic_bodies`, per-run `results`, per-epic signal maps, and strategy
`labels`, while **keeping** `aggregates`, slim `runs`, `mermaid_dag`, and slim
`epics[]` for the expandable strategy rows:

```json
{
  "lastSyncedAt": "2026-07-24T21:21:48.739Z",
  "schemaVersion": "1.0",
  "generatedAt": "2026-07-24T00:00:00Z",
  "source": { "data_dir": "…" },
  "signalNames": ["…"],
  "investigationSignalNames": ["…"],
  "counts": { "runs": 9, "strategies": 25 },
  "aggregates": { "…": "verbatim from data.json" },
  "runs": [
    { "run_id": "…", "started": "…", "completed": "…", "duration_minutes": 10.7,
      "total": 2, "passed": 2, "failed": 0, "errors": 0, "avg_score": 14,
      "score_max": 14, "submitted_epics": 9 }
  ],
  "strategies": [
    { "strat_id": "RHAISTRAT-1", "title": "…", "priority": "Major",
      "epic_count": 4, "critical_path_length": 3, "revised": true,
      "mermaid_dag": "graph TD…",
      "review": { "score": 14, "pass": true, "recommendation": "accept" },
      "epics": [
        { "epic_id": "RHAISTRAT-1-E001", "title": "…", "type": "Implementation",
          "implementation_type": "standard", "priority": "P0", "component": "MLflow",
          "ai_implementability": "High", "jira_key": "RHAI-137", "dependencies": [] }
      ],
      "run_history": [{ "run_id": "…", "score": 14, "status": "passed", "epic_count": 2 }] }
  ]
}
```

### API

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/ai-impact/decomposer` | `ai-impact:read` | Snapshot for the Feature Decomposer tab (adds `jiraHost` from `JIRA_HOST`). |
| `GET` | `/api/modules/ai-impact/decomposer/status` | admin, `ai-impact:read` | `{ lastSyncedAt, generatedAt, counts }`. |
| `POST` | `/api/modules/ai-impact/decomposer` | admin, `ai-impact:write` | Push the canonical `data.json`; stores the projected subset. Returns `{ status: "stored", runs, strategies }`. No-op in demo mode. |
| `DELETE` | `/api/modules/ai-impact/decomposer` | admin, `ai-impact:write` | Clears the snapshot (writes the empty skeleton, never `null`). |

**Notes:**
- Push model mirrors strat-creator → `/features/bulk`, but the decomposer store is
  **self-contained** in `ai-impact` (not forwarded to releases) — decomposition
  results are an AI-Impact-only concern.
- The KPI tiles and distribution charts render straight from the pre-computed
  `aggregates`; Org Pulse does **no** re-aggregation (display-layer only). The
  "Showing" date filter scopes the strategy list + volume-by-run trend (using
  `run_history` timestamps); the `aggregates`-backed cards remain all-time.
- The demo fixture at `fixtures/ai-impact/decomposer.json` is a real subset
  projected from a pipeline `data.json`.

## AI Impact — Features (`data/ai-impact/features.json`) — DEPRECATED

> **Deprecated.** Feature review data is now stored in the unified releases
> execution store at `data/releases/execution/features/{KEY}.json` under the
> `aiReview` namespace. See [Releases — Execution Feature Detail](#releases--execution-feature-detail-datareleasesexecutionfeatureskeysjson)
> for the current schema. This legacy file is kept only as a migration source
> and demo-mode fallback.

Feature review data pushed from the strat creator pipeline. Stores the latest review and score history for each RHAISTRAT feature.

```json
{
  "lastSyncedAt": "2026-04-20T06:00:00Z",
  "totalFeatures": 75,
  "features": {
    "RHAISTRAT-1168": {
      "latest": {
        "key": "RHAISTRAT-1168",
        "title": "GPU-as-a-Service Observability",
        "sourceRfe": "RHAIRFE-262",
        "priority": "Major",
        "status": "Refined",
        "size": "L",
        "recommendation": "approve",
        "needsAttention": false,
        "humanReviewStatus": "approved",
        "scores": { "feasibility": 2, "testability": 1, "scope": 2, "architecture": 2, "total": 7 },
        "reviewers": { "feasibility": "approve", "testability": "revise", "scope": "approve", "architecture": "approve" },
        "components": ["Platform Core"],
        "labels": ["strat-creator-auto-created", "tech-reviewed"],
        "runId": "20260419-013035",
        "runTimestamp": "2026-04-19T01:30:35Z",
        "reviewedAt": "2026-04-19T01:30:35Z"
      },
      "history": [
        {
          "scores": { "feasibility": 1, "testability": 1, "scope": 2, "architecture": 1, "total": 5 },
          "recommendation": "revise",
          "needsAttention": true,
          "humanReviewStatus": "awaiting-review",
          "reviewedAt": "2026-04-12T01:30:00Z"
        }
      ]
    }
  }
}
```

**Notes:**
- `latest` contains the full feature review (scores, reviewers, labels, etc.). Used by list, detail, and chart views.
- `history` contains prior reviews with a trimmed payload (only `scores`, `recommendation`, `needsAttention`, `humanReviewStatus`, `reviewedAt`). Full labels and reviewers are only kept in `latest` to control file size.
- History is sorted newest-first, capped at 20 entries per feature (`MAX_HISTORY`).
- `lastSyncedAt` and `totalFeatures` are updated on every write (PUT single or POST bulk).
- `scores`: each dimension (`feasibility`, `testability`, `scope`, `architecture`) is an integer 0-2. `total` is the sum (0-8).
- `recommendation` is one of `"approve"`, `"revise"`, `"reject"`.
- `humanReviewStatus` is derived from `labels`: `"approved"` if labels contain `strat-creator-human-sign-off`, `"needs-review"` if `strat-creator-needs-attention`, otherwise `"awaiting-review"`.
- `components` is an array of Jira component names (strings). Empty array if the feature has no components.
- The API accepts both camelCase and snake_case field names (from `summary.json` pipeline output). Normalization happens in validation.
- Upsert is idempotent: if `latest.reviewedAt` matches the incoming `reviewedAt`, the write is skipped and returns `"unchanged"`.
- The file is written atomically (write-to-temp-then-rename) to prevent corruption.
- On DELETE, the file is written as `{ "lastSyncedAt": null, "totalFeatures": 0, "features": {} }`.

## AI Impact — Config (`data/ai-impact/config.json`)

Admin-configurable settings for the AI Impact module.

```json
{
  "jiraProject": "RHAIRFE",
  "linkedProject": "RHAISTRAT",
  "createdLabel": "rfe-creator-auto-created",
  "revisedLabel": "rfe-creator-auto-revised",
  "testExclusionLabel": "rfe-creator-skill-testing",
  "linkTypeName": "Cloners",
  "excludedStatuses": ["Closed"],
  "lookbackMonths": 12,
  "trendThresholdPp": 2
}
```

**Notes:**
- All string fields are validated against JQL injection (no quotes, parens, semicolons, backslashes)
- `lookbackMonths` must be an integer between 1 and 120
- `trendThresholdPp` is the percentage-point threshold for classifying trends as "growing" or "declining" (0-50)
- Defaults are used when no config file exists

## AI Impact — Component Onboarding & Offboarding (`data/ai-impact/component-onboarding-data.json`)

Ingested by the `component-onboarding-offboarding-sync` CI job in
`rhoai-component-onboarding` through `POST /api/modules/ai-impact/component-onboarding/bulk`
(the dataset is deleted first, then upserted in chunks). One entry per Jira ticket,
keyed by issue key, with `latest` + `history` snapshots:

```json
{
  "fetchedAt": "2026-11-23T00:00:00.000Z",
  "totalComponents": 1,
  "components": {
    "RHOAIENG-102732": {
      "latest": {
        "key": "RHOAIENG-102732",
        "summary": "[Offboarding] Konflux Offboarding odh-foo (ODH)",
        "status": "Resolved",
        "completionStatus": "completed",
        "activity": "offboarding",
        "productContext": "ODH",
        "onboardingSteps": {},
        "offboardingSteps": { "validate": true, "removeKrd": true },
        "syncedAt": "2026-11-23T00:00:00.000Z"
      },
      "history": []
    }
  }
}
```

**Notes:**
- `activity` is optional on ingest and defaults to `onboarding`, so older sync clients
  keep working unchanged. Valid values: `onboarding`, `offboarding`.
- Onboarding records fill `onboardingSteps`; offboarding records fill `offboardingSteps`
  (`validate`, `removeKrd`, `removeOkc`, `removePullPipelines`, `removeBundle`,
  `removeOperator`, `syncComponentTekton`, `removeComponentCr`).
- `completionStatus` is re-derived from the latest Jira status on read;
  `component-offboarding-completed` is treated like `component-onboarding-completed`.
- History entries keep `activity`, `completionStatus`, `onboardingSteps`,
  `offboardingSteps`, `onboardingMethod` and `syncedAt` (max 20 entries).
- The full ingest contract lives in
  `modules/ai-impact/server/component-onboarding/validation.js`.

## Releases — CVE Sustaining Snapshot (`data/releases/cve-sustaining/latest.json`)

The CVE sustaining snapshot may include `slaCompliance` for quarterly SLA and
possibly-closable counts, and `actionReportRecords` for the component-scoped CVE
Action Report. Open issues are tickets not in the `Closed` or `Resolved`
statuses (Release Pending included). The count of `Release Pending` CVE
tickets is exposed separately via top-level `releasePending` (integer) and
`releasePending_jql` (Jira drill-down link using `status = "Release Pending"`);
snapshots cached before these fields existed get them derived on read from the
cached open issue records. The component-scoped CVE Action Report exposes the
same count via `summary.releasePending` (`count` + `jql`), and its
`actionReportRecords` items now carry a `status` projection. Each open issue
projection includes a `possiblyClosable` flag
used to highlight matching tickets in drill-down lists. Newly aggregated snapshots
set top-level `upstreamComponentDataVersion` to `2`; each `openIssueRecords` item
includes Jira `labels` as a string array, `upstreamComponent` as a trimmed string
or `null`, and `cvss` as a normalized one-decimal score string or `null`. The
component comes from Jira `customfield_10632`; absent, blank, or non-string values
project as `null`, and non-array labels project as `[]`. CVSS comes from Jira
`customfield_10859`; missing or malformed scores project as `null`. The fixture
shows synthetic matching component names across release versions and ecosystems.
Older cached snapshots with version `1` include the upstream component projection
but not CVSS: the report continues to show all rows by default and disables its
severity filter until refresh. Snapshots without the version marker still lack
upstream component metadata and require refresh before the report can display them.

```json
{
  "upstreamComponentDataVersion": 2,
  "slaCompliance": {
    "possiblyClosableCount": 5,
    "quarters": [
      {
        "label": "Q3 2026",
        "quarterStart": "2026-07-01",
        "quarterEnd": "2026-09-30",
        "resolvedCount": 4,
        "newOpenCount": 3,
        "possiblyClosableCount": 2,
        "noSlaDate": 1,
        "total": 3,
        "metSla": 2,
        "missedSla": 1,
        "pct": 67,
        "breachedIssues": [
          {
            "key": "RHAIENG-456",
            "summary": "CVE-2026-0456 in example package",
            "component": "Model Serving",
            "versions": ["rhoai-2.17"],
            "status": "Resolved",
            "assignee": "Alice Example",
            "slaDate": "2026-09-20",
            "resolved": "2026-09-21T12:00:00.000Z",
            "possiblyClosable": true
          }
        ]
      }
    ]
  },
  "actionReportRecords": {
    "open": [
      {
        "key": "RHAIENG-123",
        "components": ["Model Serving"],
        "slaDate": "2026-10-16",
        "dueDate": "2026-10-02",
        "created": "2026-08-12T14:30:00.000Z",
        "resolved": null,
        "labels": ["rhai-cve-review-needs-action"],
        "cvss": "7.5"
      }
    ],
    "all": [
      {
        "key": "RHAIENG-123",
        "components": ["Model Serving"],
        "created": "2026-08-12T14:30:00.000Z",
        "resolved": "2026-09-10T11:20:00.000Z"
      }
    ]
  },
  "openIssueRecords": [
    {
      "key": "RHAIENG-1001",
      "summary": "CVE-2026-0001 in golang stdlib",
      "component": "Model Serving",
      "components": ["Model Serving"],
      "versions": ["rhoai-2.17"],
      "status": "New",
      "assignee": "Alice",
      "duedate": "2026-06-01",
      "possiblyClosable": false,
      "labels": ["ecosystem:pypi"],
      "upstreamComponent": "fickling",
      "cvss": "9.8"
    },
    {
      "key": "RHAIENG-1002",
      "summary": "CVE-2026-0002 in openssl",
      "component": "Model Serving",
      "components": ["Model Serving"],
      "versions": ["rhoai-2.16", "rhoai-2.17"],
      "status": "In Progress",
      "assignee": "Alice",
      "duedate": "2026-09-15",
      "possiblyClosable": false,
      "labels": ["ecosystem:pypi"],
      "upstreamComponent": "fickling",
      "cvss": "7.5"
    },
    {
      "key": "RHAIENG-1003",
      "summary": "CVE-2026-0003 in python requests library",
      "component": "Model Serving",
      "components": ["Model Serving"],
      "versions": ["rhoai-2.17"],
      "status": "In Progress",
      "assignee": "Alice",
      "duedate": "2026-09-29",
      "possiblyClosable": false,
      "labels": ["ecosystem:npm"],
      "upstreamComponent": "fickling",
      "cvss": "5.0"
    }
  ]
}
```

`slaCompliance.quarters` contains the current quarter and previous three
quarters. `resolvedCount` includes all closed or resolved vulnerabilities with
a resolution date in the quarter. `noSlaDate` counts those without a usable SLA
Date, and `total` is the subset with an SLA Date. Therefore,
`resolvedCount = noSlaDate + total`. `metSla` counts tickets resolved on or
before their SLA Date, and `missedSla` counts tickets resolved after it. `pct`
is `metSla / total`, rounded to an integer, or zero when no tickets have an SLA
Date. `newOpenCount` counts issues open in the current snapshot whose Jira
created date falls between `quarterStart` and `quarterEnd`, inclusive. An open
ticket created in an earlier quarter is not included in this count.
`possiblyClosableCount` counts issues across all statuses that have exactly one
recognized CVE review label and that label is
`rhai-cve-review-possibly-closable`; unrelated labels do not affect the match.
The top-level `slaCompliance.possiblyClosableCount` includes all matching
issues, while each quarter's count groups them by creation date and only covers
the four displayed quarters. `possiblyClosable` on `openIssueRecords` and
`breachedIssues` is the same classification as a boolean used for the UI badge.
`breachedIssues` contains the ticket-level report for the quarter. Each record
includes the Jira key, summary, component, target versions, status, assignee,
SLA Date, resolution timestamp, and possibly-closable flag. The quarter's Breached count opens this
report inline in the dashboard; ticket keys link to their Jira issues.

Older cached snapshots may contain SLA metrics calculated from Jira Due Date
or query-based outcome links, and lack `resolvedCount`, `newOpenCount`,
`noSlaDate`, or `breachedIssues`. The report prompts the user to refresh from
Jira before showing current SLA details from those snapshots.

`open` is the current open Vulnerability cohort used for SLA-breach, due-date,
review-outcome, and age metrics. `all` is the all-status cohort used for the
90-day intake history. Each record has a Jira `key`, all assigned Jira
`components`, an ISO `created` timestamp, and `resolved` (the Jira
`resolutiondate` timestamp or `null`). Open records additionally have
`slaDate` and `dueDate` (ISO dates or `null`), Jira `labels`, and `cvss` (a
canonical one-decimal string or `null`). `slaDate` is normalized from the UTC
`issue.properties["rh-sla-dt"].value` supplied by the Red Hat Forge SLA Date
field and determines whether an issue has breached SLA. `dueDate` is sourced
from Jira `duedate` and drives the work timeline. Non-breached issues with a
past Due Date remain in that timeline with `isPastDue: true`. Dates from the
report's `asOfDate` through seven calendar days later, inclusive, have
`upcomingDueDate: true`; other rows have it set to `false`. Future dates are
included through the 90-day window. CVSS is sourced from Jira
`customfield_10859`, whose value is a string beginning with the base score (for
example, `"7.5 CVSS:3.1/..."`). Missing or malformed values are `null` and
display as **Unspecified** in score breakdowns.

The applicable company SLA policy is selected from the Jira `created` instant
in UTC: issues created before `2026-12-01T00:00:00Z` use the current policy;
issues created at or after that inclusive cutoff use the policy effective Dec.
1, 2026. This policy selection does not calculate or change an issue's SLA
deadline. Jira's Red Hat Forge `rh-sla-dt` value remains authoritative for
breach and compliance classification. If `created` is missing or invalid, the
policy version is unknown, but a valid Jira SLA date is still used.

Older snapshots may omit `actionReportRecords`; the API treats that as an
empty projection and the report remains unavailable until the next sustaining
refresh. Snapshots without `upstreamComponentDataVersion` predate the upstream
component projection and remain readable without fabricated `labels` or
`upstreamComponent` values; refresh from Jira to obtain the new fields. Extra
record fields are ignored, and missing optional values are treated as empty/null
for backward-compatible reads. Component membership is
preserved as an array because an issue is counted once in each assigned
component's report.

The CVE Upstream Components report ignores tickets without an upstream component
in both the table and donut. Its CVSS severity selector is a minimum threshold:
Critical includes scores 9.0+, High 7.0+, Medium 4.0+, and Low 0.1+; higher
severities remain included when a lower threshold is selected. All severities is
the default and includes records with missing CVSS. Selecting a threshold excludes
missing/malformed scores and filters both the donut and component counts. It trims
names, removes a leading `golang; `
(case-insensitively), and groups by the remaining component name ignoring case
across all release versions. Displayed component names are lowercase. Each
component appears once with its total unique open-ticket count and the sorted
union of its known ecosystems. Unlabeled/Unknown occurrences inherit known
ecosystems from other occurrences of the same component; **Unknown** is used only
when the entire component group has no known ecosystem. A component can list
multiple ecosystems, such as `pypi, rpm`.

The donut counts each included ticket once using its component group's inferred
ecosystems: its sole known ecosystem, **Unknown**, or **Multiple ecosystems**
when the group has more than one known ecosystem. Each slice has a unique color,
shared by its legend swatch. Ecosystem selection filters component rows by
membership without reducing their severity-filtered ticket counts or changing the
donut.
Named-component Jira links use `cf[10632] ~` phrase text search, not exact field
equality, so similarly named components may match. Links intentionally do not
restrict ecosystem labels: they include the group's unlabeled and multi-ecosystem
occurrences regardless of the selected table filter. No per-row Unknown warning
is shown.

---

## Releases — Tech Debt Priority Scoring (API Response)

`GET /api/modules/releases/tech-debt/issues` returns the complete open Bug and
Vulnerability cohort for the selected Jira components. Pass repeated
`component` parameters for named components and/or `includeNoComponent=true`
for issues whose Jira component field is empty. Vulnerabilities use
`company-sla-v1` prioritization. Bugs use the deterministic `bug-v1`
assessment. Backlog issues are returned in separate groups with independent
rank sequences.
The representative contract fixture is
`fixtures/releases/tech-debt/issues.json`.
Response metadata identifies that behavior with:

```json
{
  "selectedComponents": ["AI Core Platform"],
  "includeNoComponent": false,
  "bugScoring": {
    "modelVersion": "bug-v1",
    "mode": "active",
    "rankingApplied": true
  },
  "vulnerabilityPrioritization": {
    "modelVersion": "company-sla-v1",
    "method": "company-sla",
    "slaSource": "rh-sla-dt",
    "policyCutover": "2026-12-01T00:00:00.000Z",
    "policies": [
      {
        "version": "current",
        "label": "Current company policy",
        "effectiveFrom": null,
        "appliesTo": "Issues created before Dec 1, 2026 (UTC)",
        "deadlines": [
          { "severity": "KEV (Known Exploited Vulnerability)", "days": 5 },
          { "severity": "Critical", "days": 30 },
          { "severity": "Important", "days": 60 },
          { "severity": "Moderate", "days": 90 },
          { "severity": "Low", "days": 180 }
        ]
      },
      {
        "version": "dec-2026",
        "label": "Updated company policy",
        "effectiveFrom": "2026-12-01T00:00:00.000Z",
        "appliesTo": "Issues created on or after Dec 1, 2026 (UTC)",
        "deadlines": [
          { "severity": "KEV (Known Exploited Vulnerability)", "days": 3 },
          { "severity": "Critical", "days": 7 },
          { "severity": "Important", "days": 21 },
          { "severity": "Moderate", "days": 60, "note": "Where applicable" },
          { "severity": "Low", "days": 90, "note": "Where applicable" }
        ]
      }
    ]
  },
  "queueScoring": {
    "mode": "grouped",
    "rankingGroups": [
      { "rankGroup": "vulnerability-sla", "issueType": "Vulnerability", "rankingField": "slaDate" },
      { "rankGroup": "bug-score", "issueType": "Bug", "rankingField": "priorityScore" }
    ]
  }
}
```

### Vulnerability company SLA assessment

```json
{
  "key": "RHAIENG-123",
  "issueType": "Vulnerability",
  "createdAt": "2026-08-01T12:00:00.000Z",
  "slaDate": "2026-10-20",
  "rawScore": null,
  "priorityScore": null,
  "priorityBand": null,
  "scoreStatus": "not-applicable",
  "priorityMethod": "company-sla",
  "slaState": "breached",
  "slaDaysUntil": -6,
  "policyVersion": "current",
  "policyLabel": "Current company policy",
  "rank": 1,
  "rankGroup": "vulnerability-sla",
  "triageFlags": [
    { "code": "sla-breached", "label": "SLA breached" }
  ]
}
```

Vulnerability records retain compatibility score fields, but
`rawScore`, `priorityScore`, and `priorityBand` are `null`, and `scoreStatus`
is `not-applicable`. No weighted score or CVE guardrail is calculated.
`priorityMethod: "company-sla"` identifies the active method. `slaState` is
`breached`, `due-today`, `upcoming`, or `missing`; `slaDaysUntil` is the UTC
calendar-day difference (negative when overdue, `null` when missing/invalid).

The policy is selected from the Jira `createdAt` timestamp, normalized to UTC.
Its day counts are explanatory and do not calculate or override Jira's actual
SLA deadline:

| Policy | Jira issue creation time (UTC) | KEV | Critical | Important | Moderate | Low |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Current | Before 2026-12-01 00:00 UTC | 5 days | 30 days | 60 days | 90 days | 180 days |
| Updated (`dec-2026`) | On/after 2026-12-01 00:00 UTC | 3 days | 7 days | 21 days | 60 days* | 90 days* |

*Updated Moderate and Low timelines apply where applicable. The inclusive
cutover is `2026-12-01T00:00:00.000Z`. Missing or invalid creation timestamps
produce a null policy version and label. Do not infer Red Hat severity or KEV
status from CVSS. Jira's `rh-sla-dt` date is authoritative.

Backlog Vulnerabilities sort by valid Jira SLA date ascending (oldest breached
deadline first), oldest `createdAt` if SLA dates tie, then Jira key. Missing or
invalid SLA dates sort last. CVSS, Jira due date, review outcome, age, previous
score fields, and triage flags do not affect the order. Vulnerabilities use
`rankGroup: "vulnerability-sla"` and ranks restart at 1 independently of Bug
ranks.

`triageFlags` can include `sla-breached`, `missing-sla`,
`due-after-90-days`, `missing-due-date`, `missing-review-outcome`,
`conflicting-review-outcome`, and `missing-cvss`. The optional
`triage=exceptions` query returns only Vulnerabilities with at least one flag.
All date comparisons use UTC calendar dates. The response is calculated from
a live Jira query scoped to the selected components. Up to six recent component
selections are cached for five minutes and the response remains independent of
the CVE Sustaining report's 90-day timeline and exclusions. Bugs labeled
`ux-debt` are excluded from the live cohort and the historical trend collector.

### Bug score

Bug records use `scoreStatus: "scored"`. Their effective score determines
ordering within the Bug backlog group. Bugs use `rankGroup: "bug-score"` and
their ranks restart at 1 independently of Vulnerability ranks.

```json
{
  "key": "RHAIENG-456",
  "issueType": "Bug",
  "rawScore": 62,
  "priorityScore": 70,
  "scoreStatus": "scored",
  "scoreModel": "bug-v1",
  "primaryBugType": {
    "code": "approved-release-blocker",
    "label": "Approved Release Blocker"
  },
  "classificationSignals": [
    {
      "code": "approved-release-blocker",
      "label": "Approved Release Blocker",
      "evidence": "Release Blocker is Approved"
    }
  ],
  "priorityBand": {
    "level": "P1",
    "label": "Urgent",
    "expectedAction": "Begin within 2–4 business days"
  },
  "scoreBreakdown": {
    "customerImpact": { "points": 0, "state": "No customer or field signal" },
    "deliverySecurity": { "points": 22, "state": "Approved Release Blocker" },
    "detectionSource": { "points": 4, "state": "DevTestOps automated test failure" },
    "jiraSeverity": { "points": 16, "state": "High" },
    "dueDate": { "points": 15, "state": "Past due" },
    "age": { "points": 5, "state": "13+ weeks" }
  },
  "guardrail": {
    "applied": true,
    "minimumScore": 70,
    "reasons": ["Approved Release Blocker guarantees at least P1"]
  }
}
```

Only the highest matching rule in each dimension contributes points:

| Dimension | Points |
| --- | --- |
| Customer impact | 30 SFDC-linked; 15 BU/SSA/Early Access feedback without SFDC; otherwise 0 |
| Delivery/security | 25 pre-release CVE; 22 Approved blocker; 20 Snyk SCA; 16 Snyk SAST; 14 generic Snyk; 12 Security/Conforma/TLS; otherwise 0 |
| Detection source | 5 operator auto E2E; 4 DevTestOps test failure; 3 workflow validation; 2 CI/nightly/gate/human test; otherwise 0 |
| Jira severity | 20 Blocker/Highest; 16 Critical/High; 12 Major; 8 Medium/Normal; 4 Low/Minor; 2 Lowest; otherwise 0 |
| Jira Due Date | 15 past due; 13 within 7 days; 9 within 30; 5 within 90; 2 later; missing 0 |
| Issue age | 5 for 13+ weeks; 4 for 8–12; 3 for 4–7; 2 for 2–3; otherwise 0 |

The primary Bug type is selected in this order: Dashboard Integration E2E,
Build Cannot Run, Affecting customer, Pre-release CVE, Approved Release
Blocker, Snyk, BU/SSA/field feedback, Operator auto E2E blocker, DevTestOps
automated test failure, Workflow validation, Unclassified automation, then
Component-team/unclassified.
An unmatched DevTestOps, RHOAIENG AutomationBot, or Workflow Validation
reporter is classified as Unclassified automation immediately before the
Component-team fallback. Component-team/unclassified is reserved for
non-source reporters when no higher-precedence source rule matches.
All matching evidence remains in `classificationSignals`. SFDC membership is
derived by a parallel Jira key query because the field is not read directly
from issue results. If that lookup fails, the API uses its existing stale-cache
fallback instead of treating every issue as non-customer-facing.

Classification evidence is normalized case-insensitively. The source rules are:

- Dashboard Integration E2E: `cypress_found_bug`. It retains the existing
  two-point secondary detection contribution.
- Build Cannot Run: `dsc-not-ready`. It adds no raw-score category points.
- Affecting customer: `SFDC_Cases_Counter > 0`.
- Field feedback: `AIBU_Feedback`, `AISSA_Feedback`, or
  `BU_EarlyAccess_Feedback` without SFDC.
- Pre-release CVE: `prerelease-cve-remediation` plus the DevTestOps Jira Bot
  reporter.
- Approved blocker: Release Blocker option `16772` / Approved.
- Snyk: `snyk` plus the RHOAIENG AutomationBot reporter. `dependency` or
  `vuln` identifies SCA; `code-analysis` or a `cwe` label identifies SAST. SCA
  wins when both subtypes match.
- Operator auto E2E: `odh-operator-auto-e2e-blocker` plus RHOAIENG
  AutomationBot.
- DevTestOps automated test: `test-failed` plus DevTestOps Jira Bot.
- Workflow validation: Workflow Validation reporter.
- Other detection: CI/nightly, release tooling, human `test-failed`, or
  human-filed `gate:*` labels.

Dashboard Integration E2E, Build Cannot Run, and Approved Release Blocker each
have an effective score floor of 70/P1. An affecting-customer Bug with Jira
priority Blocker, Highest, Critical, or High also has a 70/P1 floor. The two
new build-blocking guardrails do not add raw-score points. Missing Bug fields
receive zero points and no uncertainty bonus.
The score reuses the shared P0–P4 bands and UTC date boundaries. Bugs sort by
effective score descending, then earliest Jira Due Date, oldest creation date,
and Jira key. In a mixed result, the Vulnerability SLA group is displayed first,
followed by the Bug score group; each group's backlog ranks start at 1.

---

## Releases — Tech Debt Six-Month Trends (`releases/tech-debt/trends.json`)

The scheduled Tech Debt collector uploads this compact Jira event snapshot to
`POST /api/modules/releases/tech-debt/trends/bulk`. The dashboard reads filtered
aggregates from `GET /api/modules/releases/tech-debt/trends` using repeated
`component` parameters, optional `includeNoComponent=true`, and an optional
`issueType=Bug|Vulnerability` parameter. `includeNoComponent` selects Jira
issues whose component field is empty and may be combined with named components.
The representative fixture is `fixtures/releases/tech-debt/trends.json`.

```json
{
  "schemaVersion": 1,
  "generatedAt": "2026-10-29T06:00:00.000Z",
  "window": {
    "months": ["2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10"],
    "startDate": "2026-05-01",
    "endExclusive": "2026-11-01",
    "timezone": "UTC"
  },
  "projects": ["RHAI", "RHAIENG", "RHOAIENG", "INFERENG", "AIPCC"],
  "issueCount": 2,
  "events": [
    {
      "key": "RHAIENG-100",
      "issueType": "Bug",
      "category": "customer-linked",
      "components": ["AI Core Platform", "Model Serving"],
      "createdMonth": "2026-08",
      "resolvedMonth": "2026-10"
    },
    {
      "key": "RHAIENG-101",
      "issueType": "Vulnerability",
      "category": "vulnerability",
      "components": [],
      "createdMonth": "2026-10",
      "resolvedMonth": null
    }
  ],
  "weeklyBugs": {
    "granularity": "iso-week",
    "timezone": "UTC",
    "startDate": "2026-05-01",
    "throughDate": "2026-10-29",
    "totals": { "created": 4, "resolved": 1 },
    "weeks": [
      { "week": "2026-W18", "startDate": "2026-04-27", "created": 0, "resolved": 0 },
      { "week": "2026-W19", "startDate": "2026-05-04", "created": 0, "resolved": 0 }
    ]
  },
  "bugFixVersions": {
    "sourceField": "fixVersions",
    "assignment": "one-bucket-per-issue",
    "total": 4,
    "versions": [
      { "version": "3.5 GA RHOAI RELEASE", "count": 2 },
      { "version": "Multiple Fix Versions", "count": 1 },
      { "version": "No Fix Version", "count": 1 }
    ]
  },
  "bugAffectsVersions": {
    "sourceField": "versions",
    "assignment": "one-bucket-per-issue",
    "total": 4,
    "versions": [
      { "version": "3.5 GA RHOAI RELEASE", "count": 2 },
      { "version": "Multiple Affects Versions", "count": 1 },
      { "version": "No Affects Version", "count": 1 }
    ]
  }
}
```

`createdMonth` is derived from Jira `created`; `resolvedMonth` is derived from
`resolutiondate`. Either may be null, but at least one must fall within the six
calendar-month window. Bug categories use the existing primary Bug classifier;
Vulnerability issues use `vulnerability`. The API counts a multi-component
issue in every matching component panel while deduplicating the overall
Received and Resolved totals by Jira key. An empty `components` array represents
the **No component** panel. Snapshots older than 48 hours are served with a
warning. A refreshed snapshot is required after classifier or component-scope
changes to populate updated historical events.

`weeklyBugs` is an additive schema-version-1 field precomputed by the collector.
It contains every contiguous ISO-8601 week from the week intersecting
`window.startDate` through the partial week containing `generatedAt`; zero-count
weeks are retained. Only Jira Bugs contribute. Created uses `created`, Resolved
uses `resolutiondate`, and an issue can contribute once to both series. The
organization-wide aggregation counts multi-component Bugs once and includes
empty component arrays. The example above abbreviates the contiguous `weeks`
array; the stored fixture contains the complete series.

`bugFixVersions` is an additive schema-version-1 distribution for the same
unique Bugs represented by the six-calendar-month snapshot. It uses Jira Fix
Version. A Bug with one Fix Version is assigned to that version, a Bug without
one is assigned to **No Fix Version**, and a Bug with more than one is assigned
to **Multiple Fix Versions**. This one-bucket-per-issue rule keeps the total and
pie-chart percentages based on unique Bugs rather than version associations.
Older valid snapshots may omit this field.

`bugAffectsVersions` applies the identical unique-Bug assignment to Jira's
**Affects versions** field (`versions`). Empty values use **No Affects
Version**, and issues with multiple values use **Multiple Affects Versions**.
The client toggles between these two precomputed distributions without querying
Jira or changing the historic cohort.

`GET /api/modules/releases/tech-debt/trends/weekly-bugs` returns the precomputed
weekly series plus Fix Version and Affects Version distributions independently
of dashboard filters, together with snapshot age metadata. Older valid snapshots that omit
`weeklyBugs` continue serving monthly trends; the weekly endpoint returns a
specific unavailable response until the next collector refresh. A snapshot
with weekly data but no version distributions continues serving the line chart
and marks unavailable pie choices until refresh.

---

## Releases — Delivery Config (`data/releases/delivery/config.json`)

Admin-configurable settings for the Releases module delivery domain (formerly Release Analysis).

```json
{
  "projectKeys": ["RHOAIENG"],
  "storyPointsField": "customfield_10028",
  "featureWeightField": "",
  "baselineDays": 180,
  "baselineMode": "p90",
  "riskIssuesPerDayGreen": 1,
  "riskIssuesPerDayYellow": 10,
  "productPagesReleasesUrl": "",
  "productPagesProductShortnames": ["rhoai", "rhelai"],
  "productPagesBaseUrl": "https://productpages.redhat.com",
  "productPagesTokenUrl": "https://auth.redhat.com/auth/realms/EmployeeIDP/protocol/openid-connect/token",
  "jiraAllProjects": false,
  "targetVersionField": "customfield_10855",
  "targetVersionJqlFragment": ""
}
```

**Notes:**
- `productPagesProductShortnames` is an array of Product Pages product shortnames to track. When non-empty, overrides `productPagesReleasesUrl`.
- `productPagesBaseUrl` defaults to `https://productpages.redhat.com`. Override for non-standard instances.
- `productPagesTokenUrl` defaults to the Red Hat SSO token endpoint. Override for non-standard SSO.
- Credentials (`PRODUCT_PAGES_CLIENT_ID`, `PRODUCT_PAGES_CLIENT_SECRET`, `PRODUCT_PAGES_TOKEN`) are env-var-only and not stored in config.

---

## Releases — Release Blocker Summary (`fixtures/releases/delivery/blockers-summary.json`)

The `GET /api/modules/releases/delivery/blockers/summary` response contains
organization-wide totals from Jira Release Blocker field `customfield_10847`:

```json
{
  "total": 3,
  "proposed": 1,
  "approved": 1,
  "rejected": 1,
  "fetchedAt": "2026-11-24T12:00:00.000Z"
}
```

The cohort covers RHOAIENG, RHAIENG, RHAI, INFERENG, and AIPCC issues whose
current Release Blocker value is Proposed, Approved, or Rejected and whose Jira
Fix Version is eligible for upcoming work. An eligible Fix Version belongs to
the issue's Jira project, is neither archived nor released, and has a valid Jira
release date equal to or later than the current UTC date. Issues with no Fix
Version or only unknown, undated, invalid, past, released, or archived versions
are excluded. A multi-version issue is included when at least one Fix Version is
eligible. The cohort is independent of workflow status, priority, component,
label, and page filters. `total` is the sum of the three outcome counts.

## Releases — Release Blockers Awareness (`fixtures/releases/delivery/blockers-awareness.json`)

The `GET /api/modules/releases/delivery/blockers/awareness` response contains
the organization-wide Approved, Rejected, and Proposed cohorts across
RHOAIENG, RHAIENG, RHAI, INFERENG, and AIPCC. Approved and Rejected issues are
returned in `issues` for the Awareness table. Proposed issues are returned in
`proposedIssues` with their Triage Readiness evidence:

```json
{
  "total": 2,
  "proposedTotal": 1,
  "fetchedAt": "2026-11-24T12:00:00.000Z",
  "issues": [
    {
      "key": "RHOAIENG-APPROVED",
      "summary": "Approved organization-wide release blocker",
      "link": "https://issues.redhat.com/browse/RHOAIENG-APPROVED",
      "priority": "Blocker",
      "issueType": "Bug",
      "status": "Closed",
      "releaseBlockerStatus": "Approved",
      "assignee": "Example Owner",
      "reporter": "Example Reporter",
      "fixVersions": ["3.8 GA RHOAI RELEASE"],
      "affectedVersions": ["rhoai-3.8"],
      "components": ["Dashboard"],
      "labels": [],
      "team": "AI Core Platform",
      "isRegression": "Unknown",
      "created": "2026-11-01T09:00:00.000Z",
      "updated": "2026-11-24T10:00:00.000Z",
      "latestProposedDate": null,
      "triageReadiness": null
    }
  ],
  "proposedIssues": [
    {
      "key": "RHAI-PROPOSED",
      "summary": "Organization-wide proposed release blocker ready for triage",
      "status": "Closed",
      "releaseBlockerStatus": "Proposed",
      "latestProposedDate": "2026-11-24T11:00:00.000Z",
      "triageReadiness": {
        "ready": true,
        "criteria": {
          "fixVersion": true,
          "linkedPullRequest": true,
          "assessmentCompleted": true,
          "pmAcknowledgement": true
        },
        "missingCriteria": []
      }
    }
  ]
}
```

The same strict Fix Version eligibility rule used by the summary endpoint is
applied before this response is split into Approved/Rejected and Proposed rows.
The cohort is independent of workflow status, priority, component, label, and
page filters, so resolved and closed blockers remain visible when they target an
eligible upcoming Fix Version. `total` equals the number of serialized
Approved/Rejected `issues`; `proposedTotal` equals the number of serialized
`proposedIssues`. The Release Blockers Awareness table consumes `issues`, while
Triage Readiness consumes `proposedIssues`, sorted by the newest Proposed
transition and then Jira key. The release-scoped response retains its Proposed
fields for compatibility but does not drive the organization-wide Triage
Readiness table. If any of the five Jira project version catalogs cannot be
loaded, the organization-wide endpoints fail instead of returning a partial or
potentially stale cohort.

## Releases — Release Blockers Response (`fixtures/releases/delivery/blockers-{version}.json`)

The `GET /api/modules/releases/delivery/blockers/{version}` response contains
summary, timing, and aging statistics plus three issue collections:

- `blockers`: open Blocker-priority issues in the release scope.
- `criticalMonitoring`: open Critical or Blocker issues that are not approved blockers.
- `awarenessTrends`: open Blocker-priority issues whose Release Blocker field
  (`customfield_10847`) is not empty. The release scope matches Fix Version,
  Affects Version, or Target Version (`customfield_10855`).

Each `awarenessTrends` record includes `key`, `summary`, `link`, `priority`,
`issueType`, `status`, `releaseBlockerStatus`, `assignee`, `reporter`,
`isRegression`, `fixVersions`, `affectedVersions`, `components`, `team`,
`created`, `updated`, `latestProposedDate`, and `triageReadiness`. `isRegression`
is derived from human Jira comments and is always one of `Yes`, `No`, or
`Unknown`. Version and component values remain arrays because a Jira issue can
contain multiple values. `latestProposedDate`
is the most recent changelog transition into Proposed and is `null` when no
such transition is available.

`triageReadiness` is populated only for Proposed blockers. It is calculated
conservatively from Jira evidence and contains:

- `ready`: true only when every applicable criterion passes.
- `criteria`: booleans for `fixVersion`, `linkedPullRequest`,
  `assessmentCompleted`, and `pmAcknowledgement`.
- `missingCriteria`: human-readable unmet requirements.
- `assessmentAnswers`: answer-detection results for workaround, impact,
  early-catch, regression, and reviews/tests questions. Jira automation and bot
  comments are ignored.
- `activePullRequests`: open PRs linked through Jira development status whose
  repository belongs to `red-hat-data-services`.
- `isZStream`, `pmAcknowledgementRequired`, and `productManager`: context for
  the conditional PM acknowledgement requirement. A Fix Version containing a
  three-part semantic version, such as `3.5.1`, is treated as z-stream.

For non-z-stream releases, `criteria.pmAcknowledgement` is true because that
criterion does not apply. For z-stream releases it is true only when a human
comment contains explicit PM acknowledgement/approval, or when the configured
Product Manager authors an acknowledgement/approval comment. Missing or
unavailable Jira evidence always produces a failed criterion.

Older fixtures and cached responses may omit `awarenessTrends`; clients treat
the missing field as an empty collection. Older `awarenessTrends` records may
omit `triageReadiness`; clients display those records as Not Ready.

The `GET /api/modules/releases/delivery/blockers/trends` response contains an
unfiltered historical aggregate for Blocker-priority issues whose Release
Blocker field has the Approved (`16772`) or Rejected (`16774`) Jira option.
The cohort spans RHOAIENG, RHAIENG, RHAI, INFERENG, and AIPCC. It is independent
of page-level release, team, component, status, and priority filters, and
includes resolved issues so the trend remains historical:

```json
{
  "fetchedAt": "2026-10-18T12:00:00.000Z",
  "releases": [
    { "label": "3.5 GA RHOAI RELEASE", "approved": 3, "rejected": 1, "total": 4 }
  ],
  "components": [
    { "label": "Model Serving", "approved": 2, "rejected": 1, "total": 3 }
  ],
  "issues": [
    {
      "key": "RHOAIENG-93716",
      "link": "https://redhat.atlassian.net/browse/RHOAIENG-93716",
      "summary": "NetworkPolicies for Serving Orchestration operands",
      "releaseBlockerStatus": "Approved",
      "fixVersions": ["3.5 GA RHOAI RELEASE"],
      "affectedVersions": [],
      "trendReleases": ["3.5 GA RHOAI RELEASE"],
      "components": ["Model Serving"],
      "labels": [],
      "isRegression": "Yes",
      "couldIdentifyEarlier": "Yes",
      "earlyDetectionResponse": "Yes, an automated upgrade test would have caught the policy mismatch.",
      "earlyDetectionCategory": "Missing automated tests",
      "preventionCategory": "Add or expand automated tests",
      "prevention": "Add an upgrade-path test that validates generated NetworkPolicy resources."
    }
  ]
}
```

Release groups use the union of Jira Fix Version, Affects Version, and Target
Version values. Component groups count an issue once per assigned component;
issues without a component are grouped under `(No component)`. The endpoint
returns all matching Jira pages rather than only the releases selected in the
dashboard. The `issues` records are the deduplicated source rows used by the
continuous-improvement section. `couldIdentifyEarlier`, `earlyDetectionCategory`,
`preventionCategory`, and `prevention` are derived locally from the relevant
human Jira comment response; if no qualifying response is available, they are
`Unknown` or `null`.

---

## Releases — Release Blocker Continuous-Improvement Analysis (`releases/delivery/blocker-analysis.json`)

The optional `GET /api/modules/releases/delivery/blockers/analysis` endpoint serves the
precomputed analysis snapshot of issues whose current Release Blocker option is
Approved (`16772`) or Rejected (`16774`). It is independent of dashboard
filters. The scheduled collector fetches complete Jira comment and changelog
pages, sends only relevant human-comment excerpts to the configured
OpenAI-compatible endpoint, and uploads the validated snapshot through
`POST /api/modules/releases/delivery/blockers/analysis/bulk`.

The snapshot contains `generatedAt`, `fetchedAt`, `model`, `promptVersion`,
`partial`, `errors`, `issues`, `aggregates`, and `insights`:

```json
{
  "generatedAt": "2026-10-18T06:00:00.000Z",
  "model": "gpt-5",
  "promptVersion": "release-blocker-analysis-v1",
  "partial": false,
  "issues": [
    {
      "key": "RHOAIENG-93716",
      "link": "https://redhat.atlassian.net/browse/RHOAIENG-93716",
      "summary": "NetworkPolicies for Serving Orchestration operands",
      "components": ["Model Serving"],
      "fixVersions": ["3.5 GA RHOAI RELEASE"],
      "releaseBlocker": "Approved",
      "labels": [],
      "hasPrereleaseCveLabel": false,
      "proposedDate": "2026-09-18T12:00:00.000Z",
      "regression": "Yes",
      "regressionEvidence": "The issue was introduced during the latest upgrade.",
      "couldIdentifyEarlier": "Yes",
      "earlyDetectionResponse": "Yes, an automated upgrade test would have caught the policy mismatch.",
      "earlyDetectionCategory": "Missing automated tests",
      "preventionCategory": "Add or expand automated tests",
      "prevention": "Add an upgrade-path test that validates generated NetworkPolicy resources.",
      "analysisConfidence": "High",
      "analysisFingerprint": "sha256..."
    }
  ],
  "aggregates": {
    "overall": {
      "totalAnalyzed": 1,
      "regression": { "yes": 1, "no": 0, "unknown": 0 },
      "earlierIdentification": { "yes": 1, "no": 0, "unknown": 0 },
      "prereleaseCveRemediation": 0
    },
    "byRelease": [],
    "byComponent": [],
    "topEarlyDetectionCategories": [],
    "topPreventionActions": []
  },
  "insights": [
    { "text": "Upgrade-path validation is a prevention opportunity.", "evidenceCount": 1, "issueKeys": ["RHOAIENG-93716"] }
  ]
}
```

`regression` and `couldIdentifyEarlier` are always `Yes`, `No`, or `Unknown`.
Early-detection categories are normalized to the documented stable taxonomy;
the singular and plural “Missing automated test(s)” labels are merged into
`Missing automated tests`. Prevention has a separate stable action taxonomy so
recommendations can be grouped without losing the issue-specific text.

Overall totals deduplicate by Jira key. A Jira issue with multiple Fix Versions
or Components is counted once in each applicable group; missing values use
`No Fix Version` and `(No component)`. `proposedDate` is the most recent
changelog transition into Proposed and is `null` when unavailable.

The dashboard does not depend on this optional snapshot endpoint or a scheduled
workflow. It uses the `issues` array from the historical trends response and
applies deterministic comment classification in the application. This keeps
the displayed analysis aligned with the chart's existing Jira issue set while
leaving genuinely unanswered comments as `Unknown`.

---

## Releases — Quality Versions (`data/releases/delivery/quality/versions.json`)

All fix versions with release dates from tracked projects (RHOAIENG, AIPCC, RHAIENG, INFERENG, RHAI).

```json
[
  {
    "name": "rhoai-3.3",
    "releaseDate": "2026-03-15",
    "project": "RHOAIENG",
    "released": true
  }
]
```

**Fields:**
- `name` (string): Version name from Jira fix version
- `releaseDate` (string): ISO date (YYYY-MM-DD) when version was released
- `project` (string): Jira project key
- `released` (boolean): Whether version is marked as released in Jira

---

## Releases — Quality Bugs (`data/releases/delivery/quality/bugs-{PROJECT}.json`)

Jira bugs with affected versions, per project. Only bugs created >= version release date (post-release discovery).
The Post-Release Defects quality cohort always includes `RHAI` in addition to
the Jira projects configured for Releases delivery analysis.

```json
[
  {
    "key": "RHOAIENG-15234",
    "summary": "Dashboard fails to load when multiple models are deployed",
    "priority": "Critical",
    "status": "Closed",
    "affectedVersions": ["rhoai-3.3"],
    "components": ["Dashboard"],
    "created": "2026-03-20T10:15:00.000Z",
    "resolved": "2026-03-22T14:30:00.000Z",
    "releaseDate": "2026-03-15"
  }
]
```

**Fields:**
- `key` (string): Jira issue key
- `summary` (string): Issue summary
- `priority` (string): Jira priority name (for example, Blocker, Critical, Major, or Minor)
- `status` (string): Current Jira status
- `affectedVersions` (string[]): Array of version names this bug affects
- `components` (string[]): Array of component names
- `created` (string): ISO timestamp when bug was filed
- `resolved` (string | null): ISO timestamp when bug was resolved, or null if open
- `releaseDate` (string): Earliest release date among affected versions (for filtering)

**Files:**
- `bugs-RHOAIENG.json`
- `bugs-RHAI.json`
- `bugs-AIPCC.json`
- `bugs-RHAIENG.json`
- `bugs-INFERENG.json`

---

## Releases — Quality Components (API Response)

**Note:** Components are computed dynamically from bug files by the `GET /api/modules/releases/delivery/quality/components` endpoint. No stored `components.json` file exists.

The quality bugs endpoint accepts a comma-separated `component` query parameter. When multiple component names are supplied, a bug is included when it belongs to at least one selected component.

The API response format:

```json
[
  { "name": "Dashboard", "count": 45 },
  { "name": "Data Science Pipelines", "count": 32 },
  { "name": "Model Serving", "count": 28 }
]
```

**Fields:**
- `name` (string): Component name
- `count` (number): Number of bugs affecting this component
- Sorted by count descending

---

## Releases — Quality Priorities (API Response)

**Note:** Priorities are computed dynamically from the Jira bug cache by the
`GET /api/modules/releases/delivery/quality/priorities` endpoint. The endpoint
returns the priority names currently present in the cached Jira issues so the
post-release defects report can filter by the same values.

```json
[
  { "name": "Critical", "count": 28 },
  { "name": "Major", "count": 17 },
  { "name": "Blocker", "count": 3 }
]
```

**Fields:**
- `name` (string): Jira priority name
- `count` (number): Number of cached bugs with that priority
- Sorted by count descending, then name ascending

---

## Releases — Quality 90-Day Summary (API Response)

**Note:** Computed dynamically by the `POST /api/modules/releases/delivery/quality/90day-summary` endpoint from the user-saved version names and released dates in `okr-hub/90day-tracking-config.json` plus the cached bug files. No automatic Jira version discovery is used.

The API response format:

```json
{
  "releases": [
    {
      "version": "3.4",
      "products": [
        {
          "name": "rhoai-3.4",
          "bugCount": 12,
          "daysElapsed": 54,
          "isComplete": false,
          "releaseDate": "2026-05-08"
        },
        {
          "name": "rhelai-3.4",
          "bugCount": 5,
          "daysElapsed": 54,
          "isComplete": false,
          "releaseDate": "2026-05-08"
        },
        {
          "name": "rhaii-3.4",
          "bugCount": 3,
          "daysElapsed": 54,
          "isComplete": false,
          "releaseDate": "2026-05-08"
        }
      ],
      "total": 20
    }
  ]
}
```

**Fields (release):**
- `version` (string): Release family number (e.g., "3.4")
- `products` (array): Product-level breakdown
- `total` (number): Total bugs across all products in this release family

**Fields (product):**
- `name` (string): Full version name (e.g., "rhoai-3.4")
- `bugCount` (number): Bugs created within 90 days of GA
- `daysElapsed` (number): Days since GA, capped at 90
- `isComplete` (boolean): Whether the 90-day tracking window has closed
- `releaseDate` (string): ISO date (YYYY-MM-DD) of the GA release

The release groups and product/version names are entirely user-configured. Each configured version is tracked for 90 days from its supplied released date; `daysElapsed` is capped at 90 and `isComplete` becomes true at the end of that window.

---

## OKR Hub — 90-Day Tracking Configuration (`data/okr-hub/90day-tracking-config.json`)

Stores the release charts shown in the OKR Hub post-release bug report. Users
configure each release group, the exact Jira `affectedVersion` names to track,
and each version's released date. A removed release group is no longer shown
in the report; there is no automatic Jira-version fallback.

```json
{
  "releases": [
    {
      "version": "3.6",
      "products": [
        { "name": "rhoai-3.6", "gaDate": "2026-09-12" },
        { "name": "rhelai-3.6", "gaDate": "2026-09-12" }
      ]
    }
  ]
}
```

**Fields:**
- `releases` (array): User-defined release chart groups
- `version` (string): Display name for the release group
- `products` (array): Exact Jira affected-version entries included in the group
- `products[].name` (string): Jira `affectedVersion` name
- `products[].gaDate` (string): Released date in ISO format (`YYYY-MM-DD`)

---

## OKR Hub — Editable Scorecard Status (`data/okr-hub/editable-status.json`)

Stores user-entered OKR status text and color selections together with the
Support Case snapshot date displayed below each quarter. Snapshot dates are
shared by all Support Case product rows for a quarter and isolated by scorecard
year.

```json
{
  "entries": {
    "objective-id|Q1": {
      "status": "green",
      "summary": "On track"
    },
    "2027|objective-id|Q1": {
      "status": "yellow",
      "summary": "2027 planning in progress"
    }
  },
  "supportCaseDataAsOf": {
    "2026": {
      "Q1": "2026-04-01",
      "Q2": "2026-07-01",
      "Q3": "2026-10-01",
      "Q4": null
    }
  }
}
```

**Fields:**
- `entries` (object): Editable status records. Legacy 2026 records use
  `<objective-or-key-result-id>|<quarter>` keys; 2027 and later scorecards use
  `<year>|<objective-or-key-result-id>|<quarter>` keys so the same objective can
  retain independent status text in each year.
- `entries.*.status` (string): Scorecard status color key.
- `entries.*.summary` (string): User-entered quarter status text.
- `supportCaseDataAsOf` (object, optional): Support Case snapshot dates keyed by four-digit scorecard year.
- `supportCaseDataAsOf.<year>.Q1` through `Q4` (ISO date string or `null`): Shared quarter date. `null` intentionally leaves the date unset.

Clients that only send `entries` remain compatible; the server preserves any
stored `supportCaseDataAsOf` values. Updating either field requires the existing
`okr-hub:write` scope.

The scorecard client preserves entry keys for other years whenever it saves the
currently selected year. This keeps the legacy 2026 data compatible while the
2027 scorecard uses namespaced keys.

---

## API Tokens — `data/api-tokens.json`

Stores hashed API tokens for bearer-token authentication. Created on first token creation.

```json
{
  "tokens": [
    {
      "id": "uuid-v4",
      "name": "My CI script",
      "tokenHash": "sha256-hex-of-full-token",
      "tokenPrefix": "tt_a1b2c3d4",
      "ownerEmail": "user@redhat.com",
      "scopes": ["roster:read", "metrics:read"],
      "createdAt": "2026-04-03T12:00:00Z",
      "expiresAt": "2026-07-03T12:00:00Z",
      "lastUsedAt": "2026-04-03T14:30:00Z"
    }
  ]
}
```

**Notes:**
- Raw tokens are never stored — only SHA-256 hashes.
- `tokenPrefix` stores the first 11 characters (e.g., `tt_a1b2c3d4`) for identification.
- `scopes` controls which API endpoints the token can access. Values: an array of scope strings (e.g., `["roster:read", "metrics:write"]`), `["*"]` for wildcard full access, `[]` for no access (except `tokens:manage`), or `null` for legacy full access. Legacy tokens without a `scopes` field are treated as `null` (full access). `tokens:manage` is always implicitly granted.
- `expiresAt` is `null` for non-expiring tokens.
- `lastUsedAt` is `null` until first use, then updated (throttled to once per 60 seconds).

---

## Releases — Execution Index (`data/releases/execution/index.json`)

Derived summary index of all features in the unified feature store. Rebuilt automatically after each feature write batch (pipeline ingest, Jira sync, or discovery).

```json
{
  "fetchedAt": "2026-04-08T06:00:00Z",
  "schemaVersion": "v2",
  "featureCount": 42,
  "features": [
    {
      "key": "RHAISTRAT-123",
      "summary": "Implement model serving autoscaling",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "priority": "Normal",
      "assignee": "Alice Smith",
      "fixVersions": ["RHOAI 2.16", "RHOAI 2.17"],
      "labels": ["core"],
      "completionPct": 75,
      "epicCount": 5,
      "issueCount": 30,
      "blockerCount": 1,
      "health": "GREEN",
      "lastUpdated": "2026-06-01T00:00:00Z",
      "targetVersions": ["3.5"],
      "pm": "Product Manager",
      "architect": "Architect Name",
      "parentKey": "RHAISTRAT-100",
      "colorStatus": "Green",
      "ownerStatusColor": "Green",
      "team": "Model Serving",
      "components": ["API", "Dashboard"]
    }
  ]
}
```

**Notes:**
- `assignee` is a string in the index (flattened from the detail object shape)
- `colorStatus` and `ownerStatusColor` are identical (backward compat alias)
- `pm` is flattened to a string from the detail object shape
- `team` and `components` are Jira-sourced fields surfaced in the index for filtering
- Metrics fields (`completionPct`, `epicCount`, etc.) are derived from the detail `metrics` object

## Releases — Execution Feature Detail (`data/releases/execution/features/{KEY}.json`)

Unified per-feature file combining data from pipeline (GitLab CI), Jira enrichment, and tracking data. The `_sources` field tracks when each source last contributed.

```json
{
  "key": "RHAISTRAT-123",
  "summary": "Implement model serving autoscaling",

  "_sources": {
    "pipeline": "2026-06-04T12:00:00Z",
    "jira": "2026-06-05T08:30:00Z"
  },

  "status": "In Progress",
  "statusCategory": "In Progress",
  "colorStatus": "Green",
  "ownerStatusColor": "Green",
  "statusNotes": "On track for EA2 delivery",
  "statusSummary": "<p>On track for EA2 delivery</p>",
  "priority": "Normal",
  "assignee": { "displayName": "Alice Smith", "accountId": "5e41b8c03df51b0c937390ec" },
  "pm": { "displayName": "Jane PM" },
  "team": "Model Serving",
  "releaseType": "Feature",
  "fixVersions": ["rhoai-3.5"],
  "labels": ["core"],
  "components": ["Model Serving"],
  "docsRequired": "Yes",
  "targetEnd": "2026-07-01",
  "riceScore": 42,
  "riceStatus": "complete",
  "isBlocked": false,
  "linkedRfeKey": "RHAIRFE-1234",

  "issueLinks": [
    { "type": "Cloners", "direction": "outward", "linkedKey": "RHAIRFE-1234", "linkedSummary": "...", "linkedStatus": "Approved" }
  ],
  "epics": [
    { "key": "RHOAIENG-456", "summary": "Epic: Autoscaling backend", "status": "In Progress" }
  ],
  "architect": "Architect Name",
  "parentKey": "RHAISTRAT-100",
  "targetVersions": ["3.5"],

  "metrics": {
    "totalEpics": 5,
    "totalIssues": 30,
    "completionPct": 75,
    "blockerCount": 1,
    "health": "GREEN"
  },
  "topology": { "repos": [] },

  "created": "2026-02-26T14:49:47.944+0000",
  "updated": "2026-06-05T08:30:00.000+0000"
}
```

**Notes:**
- `assignee` is an object `{ displayName, accountId }` in the detail (flattened to string in the index)
- `colorStatus` and `ownerStatusColor` are identical (backward compat alias during migration)
- `_sources` timestamps indicate data freshness per source; features with only `pipeline` have not been Jira-enriched yet
- `statusNotes` (pipeline) and `statusSummary` (Jira) are different fields with different formats
- Jira-owned fields are authoritative when present; pipeline-owned fields (`metrics`, `topology`) are preserved across Jira syncs
- `aiReview` is optional; only present for features that have been scored by the AI review pipeline

**Optional — AI Review (`aiReview`):**

AI review scores and metadata pushed by the strat-creator pipeline via the AI Impact module. Stored under a single `aiReview` namespace to avoid field collisions. `humanReviewStatus` is derived from Jira labels during enrichment; sign-off details (`approvedBy`, `approvedAt`) are backfilled from the Jira changelog.

```json
{
  "aiReview": {
    "title": "Feature title from AI pipeline",
    "sourceRfe": "RHAIRFE-456",
    "size": "M",
    "recommendation": "approve",
    "needsAttention": false,
    "humanReviewStatus": "approved",
    "approvedBy": "Jane Doe",
    "approvedAt": "2026-06-01T00:00:00Z",
    "scores": {
      "feasibility": 2,
      "testability": 1,
      "scope": 2,
      "architecture": 2,
      "total": 7
    },
    "reviewers": {
      "feasibility": "approve",
      "testability": "revise",
      "scope": "approve",
      "architecture": "approve"
    },
    "labels": ["strat-creator-auto-created", "strat-creator-human-sign-off"],
    "reviewedAt": "2026-05-15T00:00:00Z",
    "runId": "run-abc-123",
    "history": [
      {
        "scores": { "feasibility": 1, "testability": 1, "scope": 2, "architecture": 1, "total": 5 },
        "recommendation": "revise",
        "needsAttention": true,
        "humanReviewStatus": "awaiting-review",
        "reviewedAt": "2026-05-01T00:00:00Z"
      }
    ]
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `title` | string | AI pipeline's title (may differ from Jira `summary`) |
| `sourceRfe` | string | Source RFE key (e.g. `RHAIRFE-456`) |
| `size` | `S\|M\|L\|XL\|null` | T-shirt size estimate |
| `recommendation` | `approve\|revise\|reject` | Overall recommendation |
| `needsAttention` | boolean | Whether human attention is needed |
| `humanReviewStatus` | `approved\|needs-review\|awaiting-review` | Derived from Jira labels |
| `approvedBy` | string\|null | Who added the sign-off label |
| `approvedAt` | string\|null | When the sign-off label was added |
| `scores` | object | Per-dimension scores (0-2) plus `total` (0-8) |
| `reviewers` | object | Per-dimension verdicts (`approve\|revise\|reject`); architecture also permits `skipped` when no assessment was performed |
| `labels` | string[] | Label snapshot from the AI pipeline push |
| `reviewedAt` | string | ISO 8601 timestamp of this review |
| `runId` | string | Pipeline run identifier |
| `history` | array | Previous review snapshots (max 20, newest first) |

The overall `recommendation` and `needsAttention` come from the pipeline's
numeric gate. Individual reviewer verdicts may disagree. An architecture
`skipped` value records the absence of an assessment and does not imply approval
or change that numeric decision. `pending` is provisional and is rejected by
the completed feature-review API in every dimension. Publishers must retain
unfinished work locally until its assessments are complete.

**Optional — Traffic Signals (`trafficSignals`):**

Heuristic narrative signals for the Feature detail **Traffic Signals** panel (blockers / warnings / flowing). Produced by `feature-traffic` (`deriveTrafficSignals`) or the offline augment script; **not** fetched separately from Jira.

```json
{
  "trafficSignals": {
    "schemaVersion": "1",
    "generatedAt": "2026-04-29T12:00:00.000Z",
    "source": "derived",
    "blockers": [
      {
        "title": "RHOAIENG-999 — integration epic in backlog",
        "detail": "Integration-related epic is Backlog while the feature is incomplete.",
        "issueKeys": ["RHOAIENG-999"]
      }
    ],
    "warnings": [
      {
        "title": "2 stale in-progress issue(s)",
        "detail": "Issues in In Progress with no update in 7+ days.",
        "issueKeys": []
      }
    ],
    "flowing": [
      {
        "title": "RHOAIENG-100 complete",
        "detail": "\"Foundation API layer\" — epic resolved (Closed).",
        "issueKeys": ["RHOAIENG-100"]
      }
    ]
  }
}
```

**Notes:**

- Each signal item has `title` (short headline), `detail` (one or two sentences), and `issueKeys` (Jira keys cited in the signal; may be empty).
- **`source`**: `"derived"` from embedded epic/issue JSON; editors may set `"edited"` after manual refinement (your pipeline may still overwrite on the next fetch unless you preserve edits out-of-band).
- Traffic **blockers** here are **not** the same as Jira **priority = Blocker** — they reflect backlog/integration risk and explicit **`isBlocked`** links on issues.

## Releases — Execution Config (`data/releases/execution/config.json`)

Admin-configurable settings for GitLab CI artifact fetching and Jira sync.

```json
{
  "gitlabBaseUrl": "https://gitlab.com",
  "projectPath": "redhat/rhel-ai/agentic-ci/feature-traffic",
  "jobName": "fetch-traffic",
  "branch": "main",
  "artifactPath": "output",
  "refreshIntervalHours": 12,
  "enabled": false,
  "jiraEnrichment": {
    "enabled": false
  }
}
```

**Notes:**
- `enabled` defaults to `false`. Module does nothing until an admin enables it in Settings.
- `artifactPath` is the directory prefix stripped from zip entry paths (e.g., `output/index.json` becomes `index.json`).
- `jiraEnrichment.enabled` enables periodic Jira sync of feature data (12h default cadence). The sync fetches all RHAISTRAT features from Jira as the authoritative source.

## Releases — Feature Tracking Config (`data/releases/execution/feature-tracking-config.json`)

Gear settings for the Execute workspace: portfolio version names, per-product Jira fixVersion strings, and optional planning-freeze overrides.

```json
{
  "releases": {
    "3.5.EA1": {
      "products": {
        "rhoai": "rhoai-3.5.EA1",
        "rhelai": "rhelai-3.5.EA1",
        "rhaii": "rhaii-3.5.EA1"
      },
      "planningFreezeOverride": "2026-04-17"
    }
  }
}
```

**Notes:**
- Keys under `releases` are portfolio versions shown as Execute version chips, ordered by planning freeze date (earliest first). User `planningFreezeOverride` wins over Product Pages.
- `products` maps family (`rhoai` / `rhelai` / `rhaii`) to the Jira fixVersion name used for hygiene and execution lookups.
- `planningFreezeOverride` is an optional `YYYY-MM-DD` date; when set it wins over Product Pages.
- Per-version tracking data is cached at `data/releases/execution/tracking-data-<version>.json` (e.g. `tracking-data-3.5.EA1.json`); in demo mode these fixtures back the Execute workspace. Keep the chip versions here aligned with the Schedule-view timeline (`releases/delivery/product-pages-releases-cache.json`) so timeline card deep-links land on a populated Execute pill.

## Releases — Execution Last Enrichment (`data/releases/execution/last-enrichment.json`)

Metadata from the most recent Jira sync.

```json
{
  "status": "success",
  "timestamp": "2026-06-05T08:30:00Z",
  "featureCount": 2400,
  "newCount": 15,
  "updatedCount": 2385,
  "duration": 124500
}
```

**Notes:**
- `featureCount` is the total number of features returned by Jira.
- `newCount` / `updatedCount` track how many features were created vs updated in the store.

## Releases — Execution Last Fetch (`data/releases/execution/last-fetch.json`)

Metadata from the most recent fetch attempt.

```json
{
  "status": "success",
  "timestamp": "2026-04-08T06:00:12Z",
  "duration": 3400,
  "fileCount": 43,
  "warnings": []
}
```

**Notes:**
- `status` is one of: `"success"`, `"error"`, `"artifact_expired"`
- `duration` is in milliseconds
- `warnings` is only present when there were non-fatal issues (e.g., unparseable JSON files)
- On error: `{ "status": "error", "message": "...", "timestamp": "..." }`
- On artifact expiration: `{ "status": "artifact_expired", "message": "...", "timestamp": "..." }`

---

## Releases — AI Planner Snapshot (`data/releases/planning/ai-planner.json`)

Feature-level release planning data pushed via CSV export. The AI Planner tab
displays features with RICE scores, FPDoR pass/fail, confidence levels, and a
bug queue panel showing component-level severity. Follows the same push/GET
pattern as the AI Impact decomposer.

### Stored snapshot

```json
{
  "lastSyncedAt": "2026-09-22T00:00:00.000Z",
  "dataDate": "2026-09-22",
  "featureCount": 100,
  "features": [
    {
      "Key": "RHAISTRAT-1001",
      "Summary": "Model serving optimization",
      "Components": ["Serving Orchestration", "Gen AI Studio"],
      "RICE": 173,
      "PlannedFor": "3.7 EA1",
      "Status": "In Progress",
      "PM": "pm-1@redhat.com",
      "DeliveryOwner": "owner-1@redhat.com",
      "Priority": "P1",
      "FPDoR": "16/17",
      "Confidence": "likely",
      "XTeam": "no"
    }
  ],
  "bugQueue": [
    {
      "component": "vLLM Runtime",
      "blocker": 3,
      "critical": 7,
      "total": 10
    }
  ],
  "metadata": {
    "source": "csv-export",
    "version": "1.0"
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `lastSyncedAt` | ISO 8601 string | When the snapshot was last pushed |
| `dataDate` | `YYYY-MM-DD` or null | Date of the source data |
| `featureCount` | number | Length of `features` array |
| `features[].Key` | string (required) | Jira issue key |
| `features[].Summary` | string (required) | Feature title |
| `features[].Components` | string[] | Jira component names |
| `features[].RICE` | number | RICE prioritization score |
| `features[].PlannedFor` | string | Release milestone (e.g. `"3.7 EA1"`) |
| `features[].Confidence` | string | `"ready"`, `"likely"`, `"likely-plus"`, or `"not-ready"` |
| `features[].XTeam` | string | Cross-team dependency: `"yes"` or `"no"` |
| `bugQueue[].component` | string | Component name |
| `bugQueue[].blocker` | number | Blocker-severity bug count |
| `bugQueue[].critical` | number | Critical-severity bug count |
| `bugQueue[].total` | number | Sum of blocker + critical |

### API

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/releases/planning/ai-planner` | `releases:read` | Full snapshot for the AI Planner tab. |
| `GET` | `/api/modules/releases/planning/ai-planner/status` | `releases:read` | `{ lastSyncedAt, featureCount, dataDate }`. |
| `POST` | `/api/modules/releases/planning/ai-planner` | admin, `releases:write` | Push a new snapshot (validates features have Key+Summary). No-op in demo mode. |
| `DELETE` | `/api/modules/releases/planning/ai-planner` | admin, `releases:write` | Clears the snapshot (writes the empty skeleton). No-op in demo mode. |

**Notes:**
- Demo fixture at `fixtures/releases/planning/ai-planner.json` is served
  transparently by demo-storage — no explicit `loadFixture()` needed.
- POST validates that every feature has non-empty string `Key` and `Summary`
  fields; rejects with 400 after 5 validation errors.

---

## Release Health Cache — `data/releases/planning/health-cache-{version}-{phase}.json`

Generated by the health pipeline (`runHealthPipeline()`). Version 4 adds FPDoR readiness.

```json
{
  "healthCacheVersion": 4,
  "cachedAt": "2026-06-09T14:30:00.000Z",
  "version": "3.5",
  "releasePhaseMode": "planning",
  "milestones": { "ea1Freeze": "...", "gaFreeze": "..." },
  "summary": {
    "totalFeatures": 45,
    "byRisk": { "green": 30, "yellow": 10, "red": 5 },
    "planningReadiness": {
      "totalChecked": 45,
      "fullyReady": 30,
      "withHardBlockers": 10,
      "withWarnings": 5,
      "byCheck": { "DoR-P1": 40, "DoR-P2": 42, "DoR-P3": 45, "DoR-P4": 35, "DoR-P5": 38 }
    },
    "fpdorReadiness": {
      "fullyPassed": 25,
      "totalFeatures": 45
    }
  },
  "features": [
    {
      "key": "RHOAIENG-1001",
      "planningChecks": {
        "checks": [
          { "id": "DoR-P1", "label": "Components Set", "passed": true, "severity": "hard-blocker", "detail": "Model Serving" }
        ],
        "passedCount": 5,
        "totalCount": 5,
        "hasHardBlockers": false,
        "hardBlockersFailed": []
      },
      "fpdor": {
        "items": [
          { "name": "Requirements Clarity", "pass": null, "source": "jira", "state": "not-checked" },
          { "name": "RICE Score", "pass": true, "source": "jira", "state": "passed" },
          { "name": "Cross-functional Engineering", "pass": true, "source": "jira", "state": "passed" },
          { "name": "Documentation", "pass": true, "source": "jira", "state": "passed" },
          { "name": "UXD", "pass": false, "source": "jira", "state": "failed" }
        ],
        "passedCount": 8,
        "totalCount": 13,
        "evaluatedCount": 13
      }
    }
  ]
}
```

| Field | Type | Added In | Description |
|-------|------|----------|-------------|
| `healthCacheVersion` | number | v1 | Schema version (current: 4) |
| `releasePhaseMode` | `"planning"` / `"execution"` / `"unknown"` | v3 | Derived from `computeMilestoneInfo().currentPhase`. `"planning"` = before GA Freeze. |
| `summary.planningReadiness` | object / null | v3 | Aggregated planning check results. Null when not in planning mode or `enablePlanningChecks` is false. |
| `summary.planningReadiness.byCheck` | object | v3 | Map of check ID to count of features passing that check (e.g., `{ "DoR-P1": 40 }`). |
| `features[].planningChecks` | object / null | v3 | Per-feature planning readiness checks (DoR-P series). Null when checks are disabled or mode is not `"planning"`. |
| `features[].planningChecks.checks[]` | array | v3 | Array of `{ id, label, passed, severity, detail }` objects. All checks have `severity: "hard-blocker"`. |
| `features[].planningChecks.hasHardBlockers` | boolean | v3 | True if any hard-blocker check failed. |
| `features[].planningChecks.hardBlockersFailed` | array | v3 | Subset of `checks` where `severity === "hard-blocker"` and `passed === false`. |
| `summary.fpdorReadiness` | object / null | v4 | Aggregate FPDoR readiness. Null in empty cache. |
| `summary.fpdorReadiness.fullyPassed` | number | v4 | Features where all evaluated FPDoR items passed (`evaluatedCount >= 6`). |
| `summary.fpdorReadiness.totalFeatures` | number | v4 | Total features assessed. |
| `features[].fpdor` | object / null | v4 | Per-feature FPDoR (Feature Planning Definition of Readiness) result. |
| `features[].fpdor.items[]` | array | v4 | Array of 17 `{ name, pass, source, state, detail, group }` objects. `pass`: `true`/`false`/`null`; `source`: `"jira"`; `state`: `"passed"`, `"failed"`, `"not-applicable"` (N/A items count as pass), or `"not-checked"` (legacy; should not appear for current evaluators). |
| `features[].fpdor.passedCount` | number | v4 | Items where `pass === true` (includes N/A items). |
| `features[].fpdor.evaluatedCount` | number | v4 | Items where `pass !== null`. |
| `features[].fpdor.applicableCount` | number | v4 | Always 17 — fixed checklist denominator (same as `totalCount`). |
| `features[].fpdor.totalCount` | number | v4 | Always 17. |

**Planning check IDs:**

| ID | Label | Data Source |
|----|-------|-------------|
| DoR-P1 | Components Set | `feature.components` |
| DoR-P2 | Product Manager Assigned | `feature.pm` |
| DoR-P3 | Release Type Set | `feature.phase` / `feature.releaseType` |
| DoR-P4 | Child Epics Created | `feature.epicCount` (enriched from execution index) |
| DoR-P5 | RFE Linked | `feature.rfe` / `feature.parentKey` |

**Graceful degradation:** If `releasePhaseMode` is missing, treat as `"unknown"` (show execution-mode view). If `planningChecks` is null on a feature, show `"--"` in the planning checks column. If `planningReadiness` is null in summary, hide the planning readiness banner.

---

## Health Metrics — `data/health-metrics/`

### Usage Events — `data/health-metrics/events/YYYY-MM.jsonl`

JSON Lines format (one JSON object per line). Partitioned by month for efficient retention pruning.

```
{"ts":"2026-05-11T15:30:00.000Z","page":"team-tracker::org-dashboard","email":"user@redhat.com","userType":"Backend","roles":["admin"]}
```

| Field | Type | Description |
|-------|------|-------------|
| `ts` | ISO string | Timestamp of the page view |
| `page` | string | `moduleSlug::viewId` composite key |
| `email` | string | User email (for unique-user counting) |
| `userType` | string | Value from configured person field at event time, or `"unknown"` |
| `roles` | string[] | User's roles at event time (e.g., `["admin"]`, `["team-admin"]`, `[]`). Legacy events may have `permissionTier` string instead; the aggregator handles both formats. |

### Monthly Aggregates — `data/health-metrics/aggregates/YYYY-MM.json`

```json
{
  "month": "2026-05",
  "generatedAt": "2026-06-01T06:00:00.000Z",
  "pages": {
    "team-tracker::org-dashboard": {
      "views": 342,
      "uniqueUsers": 28,
      "byUserType": { "Backend": 12, "Frontend": 8, "unknown": 3 },
      "byRole": { "admin": 3, "team-admin": 2, "planning-manager": 5 },
      "byPermissionTier": { "admin": 3, "manager": 10, "user": 15 }
    }
  }
}
```

### Configuration — `data/health-metrics/config.json`

```json
{
  "userTypeFieldId": "field_rq0001",
  "retentionDays": 90
}
```

### Opt-Out List — `data/health-metrics/opted-out.json`

```json
{
  "emails": ["user-who-opted-out@redhat.com"]
}
```

---

## Releases — CHI Hierarchy (`data/releases/chi-hierarchy/latest.json`)

Pre-computed Container Health Index hierarchy for Org Pulse (RHOAIENG-97404). Environments: **Prod** (`catalog.redhat.com`), **Stage** (Stage Pyxis), **Latest** (Konflux clair-scan via KubeArchive), **Nightly** (`ec-cve-run-tool`, RHEL errata-filtered). Hierarchy: Product version → Components → Images.

Fixture: `fixtures/releases/chi-hierarchy/latest.json`.

```json
{
  "fetchedAt": "2026-09-30T18:00:00.000Z",
  "activeStreams": ["rhoai-2.25", "rhoai-3.3", "rhoai-3.4", "rhoai-3.5"],
  "environments": {
    "prod": {
      "fetchedAt": "2026-09-30T18:00:00.000Z",
      "source": "catalog.redhat.com",
      "versions": [{
        "id": "rhoai-3.5",
        "tag": "v3.5",
        "summary": {
          "imageCount": 3,
          "gradeDistribution": { "A": 1, "B": 1, "D": 1 },
          "critical": 0,
          "important": 14,
          "staleImageCount": 1
        },
        "components": [{
          "name": "AI Core Dashboard",
          "summary": {
            "imageCount": 1,
            "worstGrade": "B",
            "critical": 0,
            "important": 11,
            "oldestImageAgeDays": 9
          },
          "images": [{
            "name": "odh-dashboard-rhel9",
            "grade": "B",
            "gradeDate": "2026-09-21",
            "vulnerabilityCount": 21,
            "advisories": { "Critical": 0, "Important": 11, "Moderate": 9, "Low": 1 },
            "catalogUrl": "https://catalog.redhat.com/software/containers/rhoai/odh-dashboard-rhel9",
            "lastUpdated": "2026-09-21",
            "ageDays": 9
          }]
        }]
      }]
    },
    "stage": {
      "fetchedAt": "2026-09-30T17:30:00.000Z",
      "source": "pyxis.stage.engineering.redhat.com",
      "versions": []
    },
    "latest": {
      "fetchedAt": "2026-10-06T09:00:00.000Z",
      "source": "konflux-clair-scan",
      "versions": [{
        "id": "rhoai-2.25",
        "tag": "v2.25",
        "summary": { "imageCount": 1, "gradeDistribution": { "A": 1 }, "critical": 0, "important": 0, "staleImageCount": 0 },
        "components": [{
          "name": "AI Core Dashboard",
          "summary": { "imageCount": 1, "worstGrade": "A", "critical": 0, "important": 0, "oldestImageAgeDays": 0 },
          "images": [{
            "name": "odh-dashboard-rhel9",
            "grade": "A",
            "gradeDate": "2026-10-06",
            "vulnerabilityCount": 0,
            "advisories": { "Critical": 0, "Important": 0, "Moderate": 0, "Low": 0 },
            "konfluxUrl": "https://konflux-ui.apps.example.com/ns/rhoai-tenant/applications/rhoai-v2-25/pipelineruns/odh-dashboard-v2-25-on-push-t77q6",
            "lastUpdated": "2026-10-06",
            "ageDays": 0
          }]
        }]
      }]
    },
    "nightly": {
      "fetchedAt": "2026-10-13T11:53:15.000Z",
      "source": "ec-cve-run-tool (RHEL errata filtered, Konflux Clair scan)",
      "versions": [{
        "id": "rhoai-3.6",
        "tag": "v3.6",
        "summary": { "imageCount": 2, "gradeDistribution": { "A": 1, "D": 1 }, "critical": 0, "important": 4, "staleImageCount": 1 },
        "components": [{
          "name": "AI Core Dashboard",
          "summary": { "imageCount": 1, "worstGrade": "A", "critical": 0, "important": 0, "oldestImageAgeDays": 0 },
          "images": [{
            "name": "odh-dashboard-nightly-rhel9",
            "grade": "A",
            "gradeDate": "2026-10-13",
            "vulnerabilityCount": 0,
            "advisories": { "Critical": 0, "Important": 0 },
            "scanNote": "3 CVE(s) excluded (no RHEL errata or non-RHEL fix)",
            "lastUpdated": "2026-10-13",
            "ageDays": 0
          }]
        }]
      }]
    }
  }
}
```

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/api/modules/releases/chi-hierarchy/data` | `releases:read` | Full dual-env snapshot |
| GET | `/api/modules/releases/chi-hierarchy/status` | `releases:read` | Upload / env summary |
| POST | `/api/modules/releases/chi-hierarchy/bulk` | `releases:write` | Pipeline ingest (skipped in `DEMO_MODE`) |

Image staleness: `ageDays > 14` is treated as stale in the UI. Prod/Stage `grade` / `gradeDate` / `vulnerabilityCount` align with catalog HealthIndex. Latest (Konflux builds) grades are official CHI from rhel-vex patched Critical/Important (see the in-page grading tip). Latest images use `konfluxUrl` instead of `catalogUrl`. Nightly images carry an optional `scanNote` string explaining excluded CVEs (RHEL errata filtering); it is shown in the image table when the Nightly tab is active.

`catalogUrl` must include the Pyxis repository `_id` final path segment (e.g. `…/odh-dashboard-rhel9/680cdd696ed1cf1f6cf2a587`); without it catalog.redhat.com returns 404.

**Collector / join:** External CHI pipeline (`generate_chi_report.py` + `generate_konflux_chi_report.py` + `build_chi_hierarchy.py --latest-chi`) joins catalog/Stage/Konflux images to ProdSec `openshift-ai` `components.override` (strip `rhoai/`). See CHI repo `PIPELINE.md`. Org Pulse does not call Pyxis, Konflux, or ps_modules at runtime.

**Onboarding new versions:** See [CHI-HIERARCHY.md](./CHI-HIERARCHY.md) — versions come from ProdSec `active_ps_update_streams`; no Org Pulse code change is needed when the stream and catalog tags exist.

---

## Releases — RHOAI Component Architectures (`data/releases/rhoai-component-architectures/latest.json`)

Multi-architecture build support matrix for RHOAI components across release branches. Fetched from pre-generated `multi-arch-report.yaml` files in the `red-hat-data-services/konflux-central` repo.

```json
{
  "fetchedAt": "2026-08-18T12:00:00.000Z",
  "source": { "owner": "red-hat-data-services", "repo": "konflux-central" },
  "maturity": {
    "available": true,
    "fetchedAt": "2026-08-18T12:00:00.000Z",
    "warning": null,
    "allProductComponents": [
      { "name": "AI Core Dashboard", "owner": null, "team": null },
      { "name": "AI Pipelines", "owner": null, "team": null },
      { "name": "Serving Orchestration", "owner": "jdoe", "team": "Model Serving" }
    ]
  },
  "branches": {
    "rhoai-3.5": {
      "generatedAt": "2026-08-18T10:00:00.000Z",
      "branch": "rhoai-3.5",
      "architectures": ["amd64", "arm64", "ppc64le", "s390x"],
      "components": [
        {
          "name": "odh-dashboard",
          "imageName": "odh-dashboard-rhel9",
          "image": "quay.io/rhoai/odh-dashboard-rhel9",
          "productComponent": "AI Core Dashboard",
          "architectures": {
            "amd64": { "status": "supported" },
            "arm64": { "status": "supported" },
            "ppc64le": { "status": "exception", "issueKey": "RHOAIENG-38736", "issueUrl": "https://issues.redhat.com/browse/RHOAIENG-38736", "reason": "ppc64le enablement" },
            "s390x": { "status": "incompatible", "accelerator": "cuda" }
          }
        }
      ],
      "summary": {
        "totalComponents": 15,
        "fullMultiArch": 7,
        "withExceptions": 4,
        "withIncompatible": 3,
        "withNotBuilt": 1
      }
    }
  }
}
```

**Notes:**
- `fetchedAt` is the ISO timestamp when the data was last fetched from GitHub.
- `source` identifies the GitHub repository containing the report YAML files.
- `branches` is keyed by release branch name (e.g., `rhoai-3.5`). Up to 3 most recent branches are fetched.
- `name` is the display name (RHEL suffix stripped via `stripRhelSuffix()`). `imageName` is the original name including the RHEL suffix.
- `image` is the full Quay.io image reference.
- Architecture status is one of: `"supported"` (built), `"exception"` (tracked Jira), `"incompatible"` (hardware-dependent), `"not_built"` (gap).
- `exception` entries include `issueKey`, `issueUrl`, and `reason`. `incompatible` entries include `accelerator`.
- `productComponent` is the parent product component name from the maturity report (e.g., `"Serving Orchestration"`). `null` when no mapping exists ("unmapped"). The mapping is keyed by image short name (last path segment) and built from each maturity component's top-level `images[]` array — the authoritative superset. The maturity report also exposes a narrower `deliverables[].images[]` subset, but images can be accepted at the component level without being wired to a deliverable (the report flags these with an info-level `evaluation-target-not-in-deliverable` mapping problem), so the component-level `images[]` array is the correct source to match against.
- `maturity` contains metadata about the component maturity mapping from `gitlab.cee.redhat.com/data-hub/component-maturity`. `available` indicates whether the mapping was successfully fetched. `allProductComponents` is the complete sorted list of product component objects from the maturity report: `[{ "name": "...", "owner": "..." or null, "team": "..." or null }]`. Owner and team are extracted defensively from the upstream maturity report (null if absent). For backward compatibility, the frontend also accepts string entries and normalizes them to `{ name: entry, owner: null, team: null }`. `warning` is set when the mapping fetch failed or was skipped.
- `summary` provides pre-computed counts per branch for the UI summary cards.

---

## Releases — Hygiene Features (`data/releases/hygiene/features-{version}.json`)

Per-release hygiene compliance data. Generated by the hygiene refresh handler, which fetches features from Jira and evaluates them against enabled hygiene rules.

```json
{
  "fetchedAt": "2026-05-19T06:00:00.000Z",
  "version": "RHOAI 2.14",
  "features": {
    "RHAISTRAT-1045": {
      "key": "RHAISTRAT-1045",
      "summary": "Enable GPU autoscaling for model serving",
      "issueType": "Feature",
      "status": "In Progress",
      "statusCategory": "In Progress",
      "assignee": "Jane Doe",
      "team": "Model Serving",
      "fixVersions": ["RHOAI-2.14"],
      "targetVersions": ["RHOAI-2.14"],
      "targetReleaseId": "rhoai-2.14",
      "fixReleaseId": "rhoai-2.14",
      "effectiveReleaseId": "rhoai-2.14",
      "missingTargetVersion": false,
      "components": ["serving-runtime"],
      "labels": ["GPU-as-a-Service"],
      "releaseType": "GA",
      "statusSummary": "GPU autoscaling feature is progressing well.",
      "colorStatus": "Green",
      "docsRequired": "Yes",
      "targetEnd": "2026-06-15",
      "riceStatus": "complete",
      "riceScore": 42,
      "linkedRfeKey": "RHAIRFE-100",
      "linkedRfeApproved": true,
      "statusEnteredAt": "2026-04-15T10:00:00.000Z",
      "statusSummaryUpdated": "2026-05-10T10:00:00.000Z",
      "violations": [
        {
          "id": "missing-color-status",
          "name": "Missing Color Status",
          "category": "metadata",
          "message": "This issue is in In Progress but has no color status set.",
          "remediation": "Open the issue in Jira and set the Color Status field."
        }
      ]
    }
  }
}
```

**Notes:**
- `features` is keyed by Jira issue key (not an array)
- `team` may be `null` when unassigned; `components` may be `[]`
- `assignee` is a display name string or `null`
- `violations` is an array of rule violations found by `evaluateHygiene()`. Empty array `[]` when the feature passes all rules
- Each violation has: `id` (rule identifier, e.g. `"missing-assignee"`), `name` (human label), `category` (`"ownership"`, `"timeliness"`, `"metadata"`, or `"lifecycle"`), `message` (contextual sentence), `remediation` (action guidance)
- **Version fields:** `fixVersions` is the delivery commitment (engineering); `targetVersions` is the original ask (PM). `targetReleaseId` / `fixReleaseId` resolve those Jira version names to registry release ids; `effectiveReleaseId` is the single release the feature is stored under — **Fix Version wins over Target Version** when it resolves to an active release, otherwise Target Version is used as a fallback. A feature is stored under exactly one release file (its `effectiveReleaseId`).
- `missingTargetVersion` is `true` when a Feature/Initiative has a Fix Version but no Target Version (drives the `missing-target-version` rule). When both are set but resolve to different releases in a later phase (In Progress/Review/Testing/Release Pending/Resolved/Closed), the `target-fix-version-mismatch` rule fires.
- `statusEnteredAt` and `statusSummaryUpdated` are ISO 8601 timestamps used by timeliness rules
- `linkedRfeApproved` is `true` only when the feature has a `clones` link to an RFE in Approved status
- File path uses the version display name (may contain spaces, e.g. `features-RHOAI 2.14.json`)

## Releases — Release Readiness (`data/releases/release-readiness/{version}.json`)

Pre-generated release readiness metrics served (and versioned) by
`modules/releases/server/release-readiness/routes.js`, which only reads/writes
this file — the payload itself is produced outside this repo by the external
`fetch_release_metrics.py` script and pushed via its `POST /upload` endpoint.
Rendered by `modules/releases/client/reports/ReleaseReadinessDirector.vue`.

The dashboard defaults to the available release with the latest valid
`release_schedule.ga_date` on or before the current UTC date. Future releases
and version views without a schedule are available for manual selection but
are not selected on open. If no release qualifies, no version is selected.

```json
{
  "version": "rhoai-3.5.EA2",
  "generated_at": "2026-07-01T10:00:00Z",
  "director_summary": {
    "gate_statuses": [
      { "gate": "Test Execution", "done": 23, "total": 24, "pct": 96, "rag": "GREEN", "initiative_key": "RHOAIENG-68791" }
    ],
    "test_timeline": [
      {
        "epic_key": "RHOAIENG-70001",
        "name": "Nightly",
        "done": 12,
        "total": 12,
        "pct": 100,
        "rag": "GREEN"
      }
    ]
  },
  "breakdowns": {
    "RHOAIENG-68791": {
      "test_execution": {
        "phases": [
          {
            "epic_key": "RHOAIENG-70001",
            "tasks": [
              { "key": "RHOAIENG-70101", "summary": "Nightly smoke tests", "status": "Done", "status_category": "Done", "resolution": "Done" }
            ]
          }
        ]
      }
    }
  }
}
```

**Notes:**
- `test_timeline` entries are the Epics shown as accordion rows in the "Test Execution Phases" section; `breakdowns.*.test_execution.phases[*].tasks` are the child tasks shown when a row is expanded. The row's icon, progress bar, and status badge are derived from `rag`, except that the UI shows a grey `Not Done` badge when every child task has status category `Done` and resolution `"Won't Do"` or `"Obsolete"`. Resolution is only surfaced for the child tasks, not the Epic itself.
- Task objects carry the Jira `status`/`status_category` and `resolution` (same semantics as `resolution` in [Person Metrics](#person-metrics--datapeoplenamejson): the raw Jira resolution name, or `null`/absent while unresolved).
- The UI renders a task's label as `<Status> - <Resolution>` (e.g. `"Done - Won't Do"`) whenever `resolution` is set, falling back to just `<Status>` otherwise; `resolution` is optional — older payloads without it still render using `status` alone.
- No-work resolutions (`"Won't Do"`, `"Can't Do"`, `"Obsolete"`, `"Duplicate"`, `"Cannot Reproduce"`) are rendered in a muted/gray style instead of green, even when `status_category` is `"Done"`, since the work itself wasn't completed.
- When `release_schedule.status` is `"Released"` or `"GA"`, the dashboard displays `Released with Open Tasks` in red if any test-execution task is unfinished. A task is unfinished when its status category is not `"Done"` or it has a no-work resolution. Otherwise, a released release keeps the normal green `Released` presentation.

## System Health — Disconnected Readiness Reports (`data/system-health/disconnected/reports.json`)

Disconnected readiness reports tracking repository readiness scores for disconnected environments. Generated by the disconnected readiness scheduler.

```json
{
  "lastSyncedAt": "2026-06-09T14:30:00.000Z",
  "repoCount": 6,
  "repos": {
    "opendatahub-io/odh-dashboard": {
      "latest": {
        "repo": "opendatahub-io/odh-dashboard",
        "date": "2026-06-09T12:00:00.000Z",
        "score": "READY",
        "blockerCount": 0,
        "infoCount": 2,
        "ruleCount": 5,
        "rulesPassedCount": 5,
        "rules": [
          {
            "name": "image-manifest-complete",
            "passed": true,
            "blockers": 0,
            "infos": 1,
            "findings": [
              {
                "severity": "info",
                "file": "manifests/overlays/odh/params.env",
                "line": 5,
                "image": "quay.io/opendatahub/odh-dashboard",
                "message": "Image listed in RelatedImages manifest"
              }
            ]
          }
        ],
        "false_positive_help": null
      },
      "history": [
        {
          "score": "READY",
          "blockerCount": 0,
          "infoCount": 1,
          "ruleCount": 5,
          "rulesPassedCount": 5,
          "date": "2026-06-08T10:00:00.000Z"
        }
      ]
    }
  }
}
```

**Top-level fields:**
- `lastSyncedAt`: ISO timestamp when reports were last generated
- `repoCount`: Total number of repositories tracked
- `repos`: Object mapping repository keys (org/name format) to report data

**Per-repository structure:**
- `latest`: Most recent readiness assessment containing full rule breakdown
- `history`: Array of historical assessments (summary data only, sorted newest-first)

**Latest assessment fields:**
- `repo`: Repository identifier (org/name format)
- `date`: ISO timestamp when assessment was performed
- `score`: Overall readiness score (`"READY"` or `"NOT READY"`)
- `blockerCount`: Number of failing rules with blocker-severity findings
- `infoCount`: Number of informational findings across all rules
- `ruleCount`: Total number of rules evaluated
- `rulesPassedCount`: Number of rules that passed
- `rules`: Array of detailed rule results with findings
- `false_positive_help`: Exception configuration suggestions (null if no help available)

**Rule structure:**
- `name`: Rule identifier (e.g., `"image-manifest-complete"`)
- `passed`: Boolean indicating if rule passed overall
- `blockers`: Number of blocker-severity findings for this rule
- `infos`: Number of info-severity findings for this rule
- `findings`: Array of individual rule violations/notes

**Finding structure:**
- `severity`: Finding severity (`"blocker"` or `"info"`)
- `file`: Source file where finding was detected
- `line`: Line number in source file
- `image`: Container image reference (empty string if not image-related)
- `message`: Human-readable description of the finding

**History entry fields:**
- `score`: Overall readiness score
- `blockerCount`: Number of blocker findings
- `infoCount`: Number of info findings  
- `ruleCount`: Total rules evaluated
- `rulesPassedCount`: Rules that passed
- `date`: Assessment timestamp

## System Health — E2E Health Data (`data/system-health/odh-e2e-health.json`)

E2E (end-to-end) test health data for the opendatahub-operator repository. Contains recent test runs, component failure statistics, and historical trends. Updated hourly by the E2E health scheduler.

```json
{
  "lastSyncedAt": "2026-08-11T14:30:00.000Z",
  "repository": "opendatahub-io/opendatahub-operator",
  "suites": {
    "odh": {
      "name": "OpenDataHub E2E",
      "suite": "odh", 
      "dailyStatus": {
        "status": "healthy",
        "color": "green",
        "class": "text-green-600 dark:text-green-400",
        "bgClass": "bg-green-100 text-green-800 dark:bg-green-900/20 dark:text-green-400",
        "label": "Healthy"
      },
      "totalJobs": 42,
      "passedJobs": 38,
      "rollingWindow": "14d",
      "lastUpdated": "2026-08-11T14:30:00.000Z",
      "suiteStatus": "passing",
      "successRate": 0.9,
      "repository": "opendatahub-io/opendatahub-operator"
    },
    "rhoai": {
      "name": "RHOAI E2E",
      "suite": "rhoai",
      "dailyStatus": {
        "status": "degraded",
        "color": "orange", 
        "class": "text-orange-600 dark:text-orange-400",
        "bgClass": "bg-orange-100 text-orange-800 dark:bg-orange-900/20 dark:text-orange-400",
        "label": "Degraded"
      },
      "totalJobs": 25,
      "passedJobs": 18,
      "rollingWindow": "14d",
      "lastUpdated": "2026-08-11T14:30:00.000Z",
      "suiteStatus": "failing",
      "successRate": 0.72,
      "repository": "opendatahub-io/opendatahub-operator"
    }
  },
  "summary": {
    "totalRuns": 120,
    "passRate": 0.85,
    "avgResolutionTime": "4h 30m",
    "trendDirection": "improving"
  },
  "recentRuns": [
    {
      "buildId": "1723387200123",
      "jobName": "periodic-ci-opendatahub-io-opendatahub-operator-main-odh-e2e", 
      "suite": "odh",
      "status": "passed",
      "timestamp": "2026-08-11T12:00:00.000Z",
      "prNumber": null,
      "prowUrl": "https://prow.ci.openshift.org/view/gs/origin-ci-test/logs/periodic-ci-opendatahub-io-opendatahub-operator-main-odh-e2e/1723387200123",
      "failedComponents": [],
      "runDuration": 1800
    }
  ],
  "accumulatedRuns": [],
  "componentStats": {
    "dashboard": {
      "totalRuns": 120,
      "failures": 8,
      "lastFailure": "2026-08-10T16:30:00.000Z",
      "affectedSuites": ["odh", "rhoai"],
      "failureRate": 0.067,
      "consecutiveFailures": 0,
      "classification": "ui",
      "impact": {
        "score": 65,
        "level": "medium"
      },
      "trends": {
        "direction": "stable"
      },
      "displayName": "Dashboard",
      "testSuites": ["odh", "rhoai"]
    }
  },
  "currentlyBlocking": ["kserve"],
  "assessedAt": "2026-08-11T14:30:00.000Z",
  "dataSource": "prowjobs-api-incremental",
  "datasetMetadata": {
    "accumulatedRunsCount": 120,
    "recentRunsCount": 15,
    "dataRetentionDays": 30,
    "oldestRunDate": "2026-07-12T14:30:00.000Z", 
    "newestRunDate": "2026-08-11T14:30:00.000Z"
  },
  "historical_trends": {
    "daily_status": [
      {
        "date": "2026-08-11",
        "odh": {
          "status": "healthy",
          "passRate": 0.9,
          "totalJobs": 42,
          "passedJobs": 38
        },
        "rhoai": {
          "status": "degraded", 
          "passRate": 0.72,
          "totalJobs": 25,
          "passedJobs": 18
        }
      }
    ],
    "last_updated": "2026-08-11T14:30:00.000Z"
  }
}
```

**Top-level fields:**
- `lastSyncedAt`: ISO timestamp of the last data refresh
- `repository`: Target repository being monitored
- `suites`: Test suite health summary (keyed by suite name: `odh`, `rhoai`)
- `summary`: Overall E2E health metrics across all suites
- `recentRuns`: Latest test runs from the current API fetch (~48 hours of data)
- `accumulatedRuns`: Full dataset of test runs (30-day retention for historical analysis)
- `componentStats`: Component failure statistics and analysis
- `currentlyBlocking`: Components currently causing test failures
- `assessedAt`: ISO timestamp when the assessment was performed
- `dataSource`: Data source identifier (e.g., `prowjobs-api-incremental`)
- `datasetMetadata`: Metadata about the accumulated dataset
- `historical_trends`: Daily status trends for charting (30-day retention)

**Suite health fields:**
- `dailyStatus.status`: Overall suite health (`healthy`, `stable`, `degraded`, `failing`, `broken`)
- `dailyStatus.color`: Color indicator (`green`, `orange`, `red`)
- `dailyStatus.class`/`bgClass`: Tailwind CSS classes for styling
- `successRate`: Pass rate (0.0 to 1.0) for the rolling window
- `suiteStatus`: Legacy status field (`passing` or `failing`)

**Test run fields:**
- `buildId`: Unique identifier for the test run
- `jobName`: Prow CI job name  
- `suite`: Test suite name (`odh` or `rhoai`)
- `status`: Test result (`passed`, `failed`, `pending`, `triggered`)
- `timestamp`: ISO timestamp when the test ran
- `prNumber`: Pull request number if applicable, or `null`
- `prowUrl`: Link to the Prow CI job details
- `failedComponents`: Array of component names that failed in this run
- `runDuration`: Test execution time in seconds

**Component statistics fields:**
- `totalRuns`: Total number of test runs analyzed
- `failures`: Number of runs where this component failed
- `failureRate`: Failure rate (0.0 to 1.0)
- `consecutiveFailures`: Number of consecutive recent failures
- `lastFailure`: ISO timestamp of the most recent failure
- `affectedSuites`: Array of suite names where this component has failed
- `classification`: Component type classification (e.g., `ui`, `api`, `backend`)
- `impact.score`: Numeric impact score (0-100)
- `impact.level`: Impact level (`low`, `medium`, `high`)
- `trends.direction`: Trend direction (`improving`, `stable`, `worsening`)

**Historical trends fields:**
- `daily_status`: Array of daily status snapshots, sorted newest-first
- `date`: Date in YYYY-MM-DD format
- Per-suite status includes: `status`, `passRate`, `totalJobs`, `passedJobs`
- `last_updated`: ISO timestamp when trends were last calculated

**Notes:**
- Data is updated hourly by the E2E health scheduler
- Recent runs contain ~48 hours of data for operational visibility
- Accumulated runs contain up to 30 days of data for trend analysis
- Pending/triggered tests are filtered out during storage
- Component statistics use 30-day accumulated data for accurate failure rates
- Daily status thresholds: 100% = healthy, ≥70% = stable, ≥50% = degraded, ≥20% = failing, <20% = broken

## System Health — E2E Blocker JIRAs (`data/system-health/odh-e2e-blocker-jiras.json`)

Snapshot of the currently-open Jira blocker bugs auto-filed by the
opendatahub-operator `e2e-failure-triage` automation. The automation labels every
bug it creates in `RHAI` with `odh-operator-auto-e2e-blocker` and
links it to the template issue `RHOAIENG-79740`. The `odh-e2e-blocker-jiras`
refresh handler queries Jira for open (`resolution = Unresolved`) issues in
`RHAI` and `RHOAIENG` carrying that label and writes a full snapshot.

```json
{
  "lastSyncedAt": "2026-08-11T10:00:00.000Z",
  "available": true,
  "count": 3,
  "jql": "project in (RHAI, RHOAIENG) AND labels = \"odh-operator-auto-e2e-blocker\" AND resolution = Unresolved ORDER BY created DESC",
  "jqlUrl": "https://redhat.atlassian.net/issues/?jql=...",
  "templateIssue": "RHOAIENG-79740",
  "issues": [
    {
      "key": "RHOAIENG-81234",
      "summary": "[Auto] E2E blocker: dashboard tests failing",
      "status": "New",
      "priority": "Blocker",
      "component": "Dashboard",
      "affectsVersions": ["2.20 GA RHOAI RELEASE"],
      "assignee": null,
      "created": "2026-08-10T14:22:00.000Z",
      "updated": "2026-08-11T08:15:00.000Z",
      "url": "https://redhat.atlassian.net/browse/RHOAIENG-81234"
    }
  ]
}
```

**Top-level fields:**
- `lastSyncedAt`: ISO timestamp of the last successful fetch (may be preserved from a prior run on a failed refresh)
- `available`: `false` when Jira credentials are missing or a fetch failed; `true` otherwise
- `reason`: present when `available` is false (`missing-credentials`, `fetch-error`, or `no_data`)
- `count`: number of open blocker issues
- `jql` / `jqlUrl`: the JQL used and a deep link to view the issues in Jira
- `templateIssue`: the clone template key (`RHOAIENG-79740`)
- `issues`: array of open blocker issues (see per-issue fields below)

**Per-issue fields:** `key`, `summary`, `status`, `priority`, `component` (comma-joined), `affectsVersions` (array), `assignee` (display name or null), `created`, `updated`, `url`.

**Notes:**
- Refreshed hourly by the `odh-e2e-blocker-jiras` handler. Requires the `jira` platform secret group (`JIRA_EMAIL` / `JIRA_TOKEN`).
- **Snapshot semantics:** each successful run fully overwrites the file with the current open set — no merge/accumulate — so JIRAs resolved/closed since the last run are evicted automatically.
- On a transient fetch failure the previous `issues` are preserved and `available` is set to `false` (the dashboard keeps showing last-known-good data). Missing credentials writes an empty list.

## System Health — Quality Reports (`data/system-health/quality/reports.json`)

Quality analysis reports tracking repository testing, CI/CD, and code quality practices across 8 dimensions. Reports are pushed from the quality-repo-analysis CI pipeline via the bulk API, or pulled from GitLab CI artifacts.

```json
{
  "lastSyncedAt": "2026-07-28T10:30:00.000Z",
  "totalReports": 5,
  "reports": {
    "kserve--kserve": {
      "latest": {
        "repository": "kserve/kserve",
        "overallScore": 7.4,
        "scorecard": [
          { "dimension": "Unit Tests", "score": 8.0, "status": "Comprehensive pytest suite with 800+ tests" },
          { "dimension": "Integration/E2E", "score": 7.5, "status": "E2E tests via KServe test framework" },
          { "dimension": "Build Integration", "score": 8.0, "status": "Multi-stage Docker builds with CI" },
          { "dimension": "Image Testing", "score": 6.0, "status": "Basic container smoke tests" },
          { "dimension": "Coverage Tracking", "score": 5.0, "status": "No coverage enforcement or PR gates" },
          { "dimension": "CI/CD Automation", "score": 9.0, "status": "GitHub Actions with matrix builds" },
          { "dimension": "Static Analysis", "score": 8.0, "status": "golangci-lint, mypy, ruff" },
          { "dimension": "Agent Rules", "score": 7.5, "status": "Basic CLAUDE.md with project conventions" }
        ],
        "criticalGaps": [
          { "title": "No coverage enforcement", "impact": "Regression risk", "severity": "HIGH", "effort": "4-8 hours" }
        ],
        "quickWins": [
          { "title": "Add Codecov integration", "effort": "2-3 hours", "impact": "Immediate coverage visibility" }
        ],
        "tier": "upstream",
        "component": "Model Serving",
        "team": "",
        "githubUrl": "https://github.com/kserve/kserve",
        "hasHtmlReport": false,
        "assessedAt": "2026-07-28T10:00:00.000Z"
      },
      "history": [
        { "overallScore": 6.8, "gapCount": 3, "assessedAt": "2026-07-21T10:00:00.000Z" }
      ]
    }
  }
}
```

**Top-level fields:**
- `lastSyncedAt`: ISO timestamp when reports were last synced (push or pull)
- `totalReports`: Total number of repositories with reports
- `reports`: Object mapping repo keys (`owner--repo` format, `--` separator) to report data

**Repo key format:** `owner--repo` (double-dash separator). Generated from `repository` field (`owner/repo` → `owner--repo`) or provided as `id` in the bulk payload. Must match `/^[a-zA-Z0-9._-]+--[a-zA-Z0-9._-]+$/`.

**Per-repository structure:**
- `latest`: Most recent quality assessment with full scorecard
- `history`: Array of prior assessments (summary only, sorted newest-first, capped at 52)

**Latest assessment fields:**
- `repository`: Repository identifier in `owner/repo` format
- `overallScore`: Weighted average score (0-10, one decimal)
- `scorecard`: Array of 8 dimension scores (see dimensions below)
- `criticalGaps`: Array of identified quality gaps with severity
- `quickWins`: Array of low-effort improvement suggestions
- `tier`: Repository tier (`"upstream"`, `"midstream"`, or `"downstream"`), or `null`
- `component`: RHOAI component name, or `null`
- `team`: Team name, or `null`/empty string
- `githubUrl`: Repository URL, or `null`
- `hasHtmlReport`: Boolean, true when an HTML report is stored
- `assessedAt`: ISO timestamp of the assessment

**Scorecard dimensions (8):**
`Unit Tests`, `Integration/E2E`, `Build Integration`, `Image Testing`, `Coverage Tracking`, `CI/CD Automation`, `Static Analysis`, `Agent Rules`

Each entry has: `dimension` (name), `score` (0-10), `status` (human-readable summary).

**Critical gap fields:**
- `title`: Short description of the gap
- `impact`: Expected consequence
- `severity`: `"HIGH"`, `"MEDIUM"`, or `"LOW"`
- `effort`: Estimated remediation effort

**Quick win fields:**
- `title`: Short description
- `effort`: Estimated effort
- `impact`: Expected benefit

**History entry fields:**
- `overallScore`: Score at time of assessment
- `gapCount`: Number of critical gaps at time of assessment
- `assessedAt`: Assessment timestamp

**HTML reports:** Stored separately at `system-health/quality/html/{owner--repo}.html`. Served via `GET /api/modules/system-health/quality/reports/{key}/html`.

**API:**

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/system-health/quality/reports` | `system-health:read` | List all reports (slim projection) |
| `GET` | `/api/modules/system-health/quality/reports/{key}` | `system-health:read` | Full report with history |
| `GET` | `/api/modules/system-health/quality/reports/{key}/html` | `system-health:read` | HTML report |
| `POST` | `/api/modules/system-health/quality/reports/bulk` | admin, `system-health:write` | Bulk upsert from CI pipeline |
| `DELETE` | `/api/modules/system-health/quality/reports` | admin, `system-health:write` | Clear all data |
| `GET` | `/api/modules/system-health/quality/reports/status` | admin, `system-health:read` | Data freshness info |
| `GET` | `/api/modules/system-health/quality/config` | admin, `system-health:read` | GitLab fetch config |
| `POST` | `/api/modules/system-health/quality/config` | admin, `system-health:write` | Update GitLab fetch config |
| `POST` | `/api/modules/system-health/quality/refresh` | admin, `system-health:write` | Trigger manual fetch |

---

## System Health — API Contract Test Reports (`data/system-health/api-contracts/reports.json`)

API-contract test results for every component repository onboarded to
[`red-hat-data-services/api-contract-tests`](https://github.com/red-hat-data-services/api-contract-tests).
The `system-health:api-contracts` handler uses the platform refresh registry,
with a default hourly cadence. The admin page's **Refresh** action targets API
Contracts only and has a five-minute cooldown after a successful fetch. Both
paths share one in-process lock and cancel GitHub requests after ten minutes.
Demo mode does not contact GitHub or preload an API Contracts snapshot. The
[dashboard screenshot](assets/system-health-api-contracts.png) shows the
populated view. Authentication uses the platform GitHub App installation token,
with `GITHUB_TOKEN` as a fallback. The credential needs read access to workflow
contents and Actions runs, jobs, and artifacts for the repositories being tracked.

Repository/workflow discovery is cached for 24 hours in
`system-health/api-contracts/discovery.json`. An incomplete scan never replaces
the last complete inventory. If a complete list is cached, the refresh can
still update runs for those repositories and records `partial`; otherwise it
fails without replacing the published snapshot. Partial refreshes and failures
do not advance the successful-refresh clock, so the next platform tick can retry
when the handler is due. Fetch receipts live in
`system-health/api-contracts/last-fetch.json`.

Report downloads are limited to 5 MiB per ZIP and 5 MiB per uncompressed
`report.json` entry. If a workflow's report cannot be read, the refresh records
a partial result and retains that workflow's cached data when available.
Successfully fetched sibling workflows are still published.

Discovery scans public, non-archived repositories in `opendatahub-io`. It
shortlists contract workflows by name or path, then checks the workflow body for
`api-contract-tests`, `odh-ct-bff-consumer`, or a repository-local
`contract-tests/` harness. Workflow-list entries whose file no longer exists
(deleted workflows keep an Actions registry entry) are skipped.

Status semantics:

- GitHub Actions run/job conclusions are authoritative. A repository's status is
  derived from the most recent **completed** run of each workflow: any failure
  (or a non-active workflow) is `fail`. An in-progress run is `pending` when
  there is no completed result yet; `no-runs` means the workflow never ran.
- `conclusion: action_required` (fork PR awaiting approval) is `pending`, and
  `cancelled`/`skipped`/`neutral`/`stale` are `neutral`.
- A report whose `status` is `new` means the API does not exist at the pinned
  baseline yet, so there is nothing to compare; the successful job stays `pass`
  rather than being shown as pending.
- Only `baselines[].findings` plus top-level `candidate_findings` with
  `severity: error` (manifest checks) count as **breaking findings**.
  `candidate.validation_findings` and `baselines[].validation_findings` are
  schema-quality notes and are counted separately; they never fail a check.
  `associated_candidate_findings` duplicate the top-level list and are ignored.

```json
{
  "lastSyncedAt": "2026-12-18T16:48:32.716Z",
  "generatedAt": "2026-12-18T16:48:32.716Z",
  "org": "opendatahub-io",
  "repoCount": 26,
  "discovery": { "fetchedAt": "2026-12-18T16:33:24.547Z", "cache": "fresh", "scannedRepoCount": 207 },
  "repos": {
    "opendatahub-io--model-registry": {
      "repo": "opendatahub-io/model-registry",
      "name": "model-registry",
      "url": "https://github.com/opendatahub-io/model-registry",
      "status": "pass",
      "kinds": ["openapi"],
      "workflowCount": 1,
      "checkCount": 3,
      "passedChecks": 3,
      "failedChecks": 0,
      "pendingChecks": 0,
      "neutralChecks": 0,
      "reportCount": 2,
      "breakingFindings": 0,
      "warningCount": 0,
      "validationFindings": 9,
      "latestRunAt": "2026-12-17T18:14:52Z",
      "latestResultAt": "2026-12-17T18:14:52Z",
      "error": null,
      "workflows": [
        {
          "id": 402172895,
          "name": "API contract",
          "path": ".github/workflows/api-contract.yml",
          "state": "active",
          "url": "https://github.com/opendatahub-io/model-registry/blob/main/.github/workflows/api-contract.yml",
          "status": "pass",
          "latestRun": { "id": 50123636175, "number": 306, "status": "completed", "conclusion": "success", "outcome": "pass", "createdAt": "2026-12-17T18:14:52Z", "url": "https://github.com/opendatahub-io/model-registry/actions/runs/50123636175", "event": "pull_request", "branch": "kube-linter", "sha": "a1b2c3d…", "title": "kube-linter", "actor": "contract-bot", "prNumber": 101, "prUrl": null },
          "latestResult": { "id": 50123636175, "number": 306, "conclusion": "success", "outcome": "pass", "createdAt": "2026-12-17T18:14:52Z", "url": "https://github.com/opendatahub-io/model-registry/actions/runs/50123636175" },
          "checks": [
            { "id": "model-registry-v1", "name": "api-contract (model-registry-v1) / check", "kind": "openapi", "status": "completed", "conclusion": "success", "startedAt": "2026-12-17T18:14:59Z", "completedAt": "2026-12-17T18:16:06Z", "url": "https://github.com/…/job/2", "report": null }
          ],
          "reports": [
            {
              "artifact": "contract-report-model-registry-v1",
              "artifactId": 17148666411,
              "artifactSize": 24292,
              "contractId": "model-registry-v1",
              "kind": "openapi",
              "status": "compatible",
              "outcome": "pass",
              "mode": "enforce",
              "findingsCount": 0,
              "findings": [],
              "findingsTruncated": false,
              "warningCount": 0,
              "validationFindings": 7,
              "errors": [],
              "matchPath": "^/api/model_registry/v1(/|$)",
              "crdGlob": null,
              "manifestSet": null,
              "baselines": [
                { "ref": "8912d58…", "sha": "8912d5886ed1a38cd7039848d235b4d8fb953641", "source": "default", "status": "compared", "compatible": true, "findingsCount": 0, "warningsCount": 0, "validationFindings": 7 }
              ]
            }
          ],
          "artifacts": [ { "id": 17148666411, "name": "contract-report-model-registry-v1", "size": 24292, "expired": false } ],
          "history": [
            { "id": 50123636175, "number": 306, "conclusion": "success", "outcome": "pass", "createdAt": "2026-12-17T18:14:52Z", "url": "https://github.com/…/runs/50123636175", "branch": "kube-linter", "prNumber": 101, "prUrl": null }
          ]
        }
      ]
    }
  }
}
```

**Top-level fields:**
- `lastSyncedAt` / `generatedAt`: ISO timestamp of the published snapshot; see the
  fetch receipt for complete vs. partial results and `stale` for retained repo data
- `org`: GitHub organization scanned for onboarded repositories (`opendatahub-io`)
- `repoCount`: Number of onboarded repositories
- `discovery`: `{ fetchedAt, cache, scannedRepoCount }`; `cache` is `fresh`,
  `refreshed` or `stale` (stale means discovery failed and the previous list was reused)
- `repos`: Object keyed by `owner--repo`; values are the per-repository payload below

**Per-repository fields:**
- `repo` / `name` / `url`: Full slug, short name and GitHub URL
- `status`: `pass`, `fail`, `pending`, `neutral` or `no-runs`
- `kinds`: Contract types present (`openapi`, `crd`, `manifest`, `consumer`)
- `workflowCount`, `checkCount`, `passedChecks`, `failedChecks`, `pendingChecks`, `neutralChecks`
  (`checkCount` and its pass/fail counts include contract-relevant jobs only; auxiliary jobs
  such as baseline-pin matches are excluded from the totals but still listed in the detail view)
- `reportCount`, `breakingFindings`, `warningCount`, `validationFindings`
- `latestRunAt`: Newest run (any status); `latestResultAt`: newest completed run
- `error`: Fetch error for this repo while showing cached data, else `null`
- `stale`: `true` when at least one workflow uses data retained after a failed fetch
- `workflows`: Array of workflow snapshots

**Workflow snapshot fields:**
- `id`, `name`, `path`, `state`, `url`, `status`
- `latestRun`: Newest run, any status (drives "last activity" and the run link)
- `latestResult`: Newest completed run (drives `status`, checks and reports)
- `checks`: Jobs from `latestResult`; each `{ id, name, kind, status, conclusion,
  startedAt, completedAt, url, report }`. `kind` is `openapi`, `crd`, `manifest`,
  `consumer`, `coverage` or `other`; `report` embeds the matched report summary or `null`.
  Reports match by contract/scenario ID and kind first; ambiguous reports are
  listed separately rather than changing an unrelated job or adding duplicate checks.
- `reports`: Report summaries parsed from matching artifacts
- `artifacts`: `{ id, name, size, expired }` for the latest result run
- `history`: Up to 12 recent runs (`{ id, number, conclusion, outcome, createdAt, url, branch, prNumber, prUrl }`)

**Report summary fields:**
- `artifact` / `artifactId` / `artifactSize`: Source artifact (`contract-report-<contract-id>`,
  `crd-contract-report`, `manifest-contract-report-<scenario>`)
- `contractId`: `report.contract_id`, the artifact-derived contract/scenario id, the
  manifest set or the CRD glob
- `scenarioId`: Manifest scenario from `manifest-contract-report-<scenario>`, else `null`
- `kind`: `openapi`, `crd` or `manifest`
- `status`: Raw report status (`compatible`, `breaking`, `error`, …); `outcome`: mapped to `pass`/`fail`/`pending`
- `mode`: `enforce` or `report`
- `findingsCount` / `findings` / `findingsTruncated`: Breaking findings (max 25 stored)
- `warningCount`: Unsuppressed manifest warnings (not breaking)
- `validationFindings`: Informational schema-quality notes
- `errors`: Report-level and baseline-level integrity errors
- `matchPath` / `crdGlob` / `manifestSet`: Contract scope
- `baselines`: `{ ref, sha, source, status, compatible, findingsCount, warningsCount, validationFindings }`

**Finding fields:** `{ id, text, comment, level, severity, section, operation,
operationId, path, baseline }` — `text`/`comment` are clipped to 600 characters.

**API:**

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/system-health/api-contracts/summary` | `system-health:read` | Repo projections, totals, discovery freshness and recent failures; `?status=` and `?kind=` filters |
| `GET` | `/api/modules/system-health/api-contracts/repos/{repoKey}` | `system-health:read` | Workflow snapshots, checks and reports for one repo |
| `GET` | `/api/modules/system-health/api-contracts/status` | `system-health:read` | Data freshness info |
| `POST` | `/api/modules/system-health/api-contracts/refresh` | admin, `system-health:write` | Trigger a manual GitHub fetch (5-minute cooldown) |

---

## System Health — Test Execution Dashboard (`data/system-health/test-execution/`)

Aggregated RHOAI test execution statistics shown on the "Test Execution Dashboard (Beta)" view. This is a **display-layer** feature (HC3): an external pipeline (`test-reports-opensearch`) queries Jenkins/OpenSearch, pre-computes the dashboard payloads, and pushes them via the bulk API. The app only stores and serves the JSON — it performs no aggregation.

The dataset is five separate JSON files under `data/system-health/test-execution/`:

| File | Purpose |
|------|---------|
| `heatmap.json` | Primary payload: per-component daily pass/fail/skip totals with a version\|release breakdown. Drives the heatmap table and the version trend chart. |
| `components.json` | Per-component daily series plus quality-gate execution detail (used by component drill-downs). |
| `jira_config.json` | Release → team/JQL configuration used to build Jira links. |
| `meta.json` | Generation metadata (date window, component list, data mode). |
| `nightly_health.json` | Nightly promotion-gate readiness: per-day selected runs, component states, deployment evidence, optional artifact links. Renders in a separate table even when the heatmap is empty. |

### `heatmap.json`

```json
{
  "components": [
    {
      "component": "AI Hub",
      "overall": { "execution_count": 102, "total": 6678, "passed": 6639, "failed": 39, "skipped": 0,
        "mark": { "state": "FAILED", "color": "red", "symbol": "●" } },
      "days": {
        "2026-09-16": {
          "execution_count": 8, "total": 912, "passed": 912, "failed": 0, "skipped": 0,
          "jenkins_urls": ["https://jenkins.../rhoai-smoke/65/"],
          "by_vr": {
            "3.6|EA1": { "passed": 727, "failed": 0, "skipped": 0, "total": 727,
              "jenkins_urls": ["https://jenkins.../rhoai-tier1/44/"] }
          },
          "mark": { "state": "PASSED", "color": "green", "symbol": "✓" }
        }
      }
    }
  ]
}
```

**Fields:**
- `components[]`: one entry per test component.
  - `component`: display name (matches an entry in `meta.components`).
  - `overall`: summed `total`/`passed`/`failed`/`skipped` plus `execution_count` and an optional `mark`.
  - `days`: map keyed by ISO date (`YYYY-MM-DD`). Each day has `total`/`passed`/`failed`/`skipped`, `execution_count`, an optional `jenkins_urls` array, an optional `mark`, and `by_vr`.
  - `by_vr`: map keyed by `"<version>|<release>"` (e.g. `"3.6|EA1"`). Each value has `passed`/`failed`/`skipped`/`total` and optional `jenkins_urls`. This drives version/release filtering and the version trend chart.

> The endpoint also accepts a bare array (the `components` array on its own); the client normalizes both shapes.

### `meta.json`

```json
{
  "generated_at": "2026-09-22T18:08:51.970590+00:00",
  "from_date": "2026-07-01",
  "to_date": "2026-09-22",
  "components": ["AI Hub", "AI Pipelines", "..."],
  "data_mode": "static"
}
```

### `components.json` and `jira_config.json`

`components.json` is a map keyed by component name with `overall`, a `daily[]` array, and a `quality_gates` object (per-gate, per-date execution lists). `jira_config.json` is a map with a `releases` object keyed by `"<version>|<release>"`, each carrying `fix_version`, `rhoai_jira_version`, `project`, and a `teams` map. These are stored verbatim and passed through to the client; they are consumed opportunistically for drill-downs and Jira links.

### `nightly_health.json`

Producer-computed nightly readiness (not derived from the heatmap). Stored as the inner object (same shape as the bulk `nightly_health` key).

```json
{
  "schema_version": 1,
  "generated_at": "2026-11-01T10:00:00Z",
  "timezone": "UTC",
  "selection_policy": "latest_completed_by_started_at",
  "days": [
    {
      "date": "2026-11-01",
      "stream_key": "example-stream",
      "latest_run_id": "example-job:102",
      "runs": [
        {
          "run_id": "example-job:102",
          "build_number": 102,
          "source_result": "FAILURE",
          "deployment": { "state": "failed", "evidence_ref": "…", "reason_code": "operator_gate_failed", "reason": "Deploy RHOAI operator failed: …" },
          "components": [
            {
              "id": "platform",
              "name": "Platform",
              "state": "blocked",
              "reason_code": "deployment_failed",
              "tests": null
            }
          ],
          "artifacts": { "pod_logs": null, "bvt_results": null },
          "collection": { "state": "complete", "xml_available": false, "warnings": [] }
        }
      ]
    }
  ]
}
```

**Fields:**

- `schema_version` — required; must be exactly `1` (reject other values on upload).
- `days[]` — calendar rows; each `(stream_key, date)` pair must be unique when multiple Jenkins jobs are published in one snapshot. Omit `stream_key` for single-job snapshots (legacy). `latest_run_id` selects the run shown in each matrix column; other same-day entries remain in `runs[]` for the day detail panel.
- `jenkins_jobs[]` — optional catalog for the UI job switcher: `{ "stream_key", "label", "jenkins_job" }` (folder/job path). When more than one `stream_key` appears in `days[]`, the Test Execution matrix shows a **Test results source** filter beside the date pager. Deep link: `#/system-health/test-execution?tab=gates&source=<job-basename-or-stream_key>` (for example `tab=gates&source=promotion-gate-tests`; legacy full paths such as `devops/promotion-gate-tests` still resolve).
- `runs[].promotion_gate` — optional metadata from `promotion_gate_test_summary.yaml` (`status`, `rhoai_version`, `update_channel`, `cluster_name`, `openshift_version`, optional `ods_build_url`, …).
- `runs[].gates` — optional **array** of BVT gate rows (`cluster-health`, `operator-health`) with `source_status` and `tests` counts matching the YAML; each entry must be an object with non-empty `id` (reject `{}` or non-array `gates` on bulk upload). Optional `state` uses the same enum as `components[].state`.
- `runs[].components[]` — `state` is one of `ready`, `failed`, `blocked`, `unknown`, `not_run`, `not_applicable`; `source_status` mirrors YAML `components.<id>.status` for display. When `state` is `blocked`, the UI shows **Blocked** as the readiness label and `source_status` separately (BVT/YAML). Optional `dsc_component` is the DataScienceCluster `spec.components` path the status came from (e.g. `trustyai`, `aigateway.batchGateway`); the cell caption then reads `DSC <dsc_component>: <source_status>` (legacy payloads: `DSC: <source_status>`).
- **Row identity:** one matrix row per published component (`jira_component`, else `name`). Names come from the **newest** run that has the component (runs ordered by `completed_at`/`started_at`, then `build_number`), so producer renames and remaps take effect without extra rows. When several producer ids share a published component over time, the row binds to the id the newest selected run emits; older days resolve through the shared identity.
- **Heatmap join:** match heatmap row `component` names to `components[].id` by normalizing display names (lowercase, strip non-alphanumeric). The synthetic heatmap row **RHOAI Deployment** maps to gate `operator-health`. Overlay uses each day's `latest_run_id` only (same as the nightly matrix).
- `tests: null` — no observed test results (not zero failures).
- `artifacts` — durable refs plus optional browser URLs when verified; null when unavailable.

**UI:** Test Execution Dashboard renders a **date-column matrix**; clicking a date lists all `runs[]` for that day.
- **RHOAI Releases tab — RHOAI Nightly Build Stability - DSC Readiness** (`stream_key: rhoai-nightly-bvt` only): one column per calendar date in the From/To window (default: the last 5 UTC days; Newer/Older move the window by its length). The window can't start before 2026-11-26, the first day with nightly BVT data. Version/Release select the runs shown, matched on `runs[].promotion_gate.rhoai_version` (`3.7.0-ea.1` → 3.7 / EA1, `3.6.0` → 3.6 / GA); there is no "All" and the default is the newest version/release with runs. A column whose date has no run, or no run of the selected version, shows "No available nightly builds" (or "No available 3.7 EA1 nightly builds") instead of cells and does not open the day panel. Only the date header, with its "More info" link, opens the day panel, which lists that date's runs of the selected version/release and their Jira issues. Hovering (or keyboard-focusing) the RHOAI Deployment cell of a run whose deployment is not ready opens a small card with `runs[].deployment.reason` (one sentence from the BVT summary's `failureReason`, set by TRD), when present. The heatmap, totals and trend chart are not shown on this tab.
- **Promotion Gate tab**: every other stream, with five-day paging over the snapshot and the Test Results Source filter; clicking a date or a cell opens the day panel.

**API:**

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/system-health/quality/test-execution/data` | `system-health:read` | Combined `{ heatmap, components, jira_config, meta, nightly_health, lastUpload }`; `?file=<name>` for a single payload |
| `GET` | `/api/modules/system-health/quality/test-execution/status` | `system-health:read` | Last upload receipt |
| `POST` | `/api/modules/system-health/quality/test-execution/bulk` | `system-health:write` | Push any subset of `heatmap`/`components`/`jira_config`/`meta`/`nightly_health` from the pipeline |

**Upload receipt:** `data/system-health/test-execution/last-upload.json` records `{ uploadedAt, uploadedBy, files }` after each bulk write.

---

## Product Builds Channels API

`GET /api/modules/product-builds/channels?limit=1000&offset=0` proxies the
configured dashboard's `{ source, as_of, channels }` response and pagination
headers. The client follows additional pages to populate the matrix.
`GET /api/modules/product-builds/channels/{name}` returns
`{ source, as_of, channel }`, with `wheels` and `drops` included in the channel.
Org Pulse does not persist or enrich these responses.

The dashboard uses `source: "dashboard"`, numeric RHEL version strings such as
`"9.8"`, and display release labels such as `"RHOAI 3.6-EA2"`.
`latest_drop` can be null and `drops` can be empty. Wheels contain `name` and
`version`; `kind` and the summary's `wheel_kinds` are optional. Per-drop
`changes` may be empty and `torch_version` may be null. These missing values
are preserved rather than inferred. `as_of` is the newest channel metadata
update across the collection, not a guarantee of package-crawl freshness.

The representative list and detail contracts in
`fixtures/product-builds/channels-api.json` support deterministic tests.
They are not a live-data fallback. Only demo mode without a configured
dashboard URL uses the separate sample catalog (`source: "sample"`).

## AI Catalyst Feed Configuration

`data/ai-catalyst/board-config.json` and
`data/ai-catalyst/showcase/config.json` each store:

```json
{ "feedUrl": "" }
```

`feedUrl` is a trimmed string. An empty value uses the corresponding
`POC_EXPLORER_FEED_URL` or `POC_EXPLORER_SHOWCASE_FEED_URL` environment value,
then the documented default host. A stored URL takes precedence but its origin
must still be operator-approved. Tokens are never stored in either file.
Legacy `sheetId` values are ignored; saving configuration replaces them with
the `feedUrl` format. Matching default examples live under
`fixtures/ai-catalyst/`.

## AI Catalyst Monthly Board — `data/ai-catalyst/boards/{YYYY-MM}.json`

The monthly board is a JSON array written by the AI Catalyst board sync. Each
element is one candidate parsed from the POC Explorer feed's `board-YYYY-MM`
board. The `category` value is a stable strategy-pillar key, not a display label; clients
resolve its title, short title, and color from the shared Showcase pillar
registry below.

```json
[
  {
    "title": "Feast",
    "uniqueId": "meta-research/feast",
    "link": "https://github.com/feast-dev/feast",
    "itemType": "repo",
    "source": "github",
    "sources": ["github"],
    "category": "data-science-engineering",
    "capabilityLabels": ["feature-store", "mlops"],
    "impactScore": 8.8,
    "problemStatement": "Teams need a feature store that runs on OpenShift without a separate managed service",
    "classificationReason": "Feature store for ML pipelines",
    "feasible": true,
    "feasibilityReason": "Dockerfile and quickstart run cleanly without proprietary dependencies",
    "feasibilityScore": 8.2,
    "boardFeasibilityScore": 8.2,
    "boardPassesGate": true,
    "stars": 5200,
    "language": "Python",
    "pmDecision": "Approve(asmith)"
  }
]
```

The example combines the feed's current prose fields with the feasibility verdict
fields. Some fixtures and caches, such as
`fixtures/ai-catalyst/boards/2026-09.json`, omit `problemStatement` and
`classificationReason`, while others, such as
`fixtures/ai-catalyst/boards/2026-06.json`, include both.

| Field | Type | Description |
|-------|------|-------------|
| `title` | string | Candidate display title |
| `uniqueId` | string | Stable candidate identifier; legacy rows with a blank ID use their source `link` for detail navigation without changing stored identity |
| `link` | string | Source repository or project URL |
| `itemType` | string | `repo` or another discovery item type |
| `source` | string | Primary discovery source (`github`, `hn`, `hackernews`, or `reddit`) |
| `sources` | string[] | All discovery sources for the candidate |
| `category` | string | Stable strategy-pillar key; must match a pillar key when metadata is available |
| `capabilityLabels` | string[] | Capability labels parsed from the board feed row |
| `impactScore` | number/null | Impact score from the board evaluation |
| `problemStatement` | string \| null \| undefined | Optional trimmed plain-text problem statement from feed `problem_statement`; `null` when the feed sends `null`, absent on legacy caches. Not defaulted by read-time normalization; blank, non-string, and placeholder (`none`, `n/a`, `null`, `-`) values are ignored client-side in both the 3-line board summary and the detail view |
| `classificationReason` | string \| null \| undefined | Optional trimmed plain-text classification reason from feed `classification_reason`; `null` when the feed sends `null`, absent on legacy caches. Used as the board summary fallback after `problemStatement`; blank, non-string, and placeholder (`none`, `n/a`, `null`, `-`) values are ignored client-side just like `problemStatement`, falling back to `feasibilityReason`. The candidate detail view shows it under `Classification Reason` when `problemStatement` is absent |
| `feasible` | boolean/null | Concrete POC feasibility verdict parsed strictly from feed `feasible` (`"yes"` -> `true`, `"no"` -> `false`, blank/missing/`null` -> `null` unassessed). Defaults to `null` at read time on legacy caches. The feasibility verdict pill appears only on the candidate detail view; Monthly Board cards omit it for all three states |
| `feasibilityReason` | string | Trimmed plain-text explanation from feed `feasibility_reason` (empty string `""` when absent, blank, or `null`). Defaults to `""` at read time on legacy caches. Last fallback for the board summary after `problemStatement` and `classificationReason` |
| `feasibilityScore` | number/null | Legacy numeric feasibility score kept for API compatibility; never used to infer `feasible` |
| `boardFeasibilityScore` | number/null | Legacy board feasibility score kept for API compatibility (`sort=feasibility`, `/stats`); never used to infer `feasible` |
| `boardFeasibilityEstimated` | boolean/null | Legacy flag indicating whether `boardFeasibilityScore` was estimated; `null` when unknown or blank |
| `boardPassesGate` | boolean/null | Whether the candidate passes the board gate; `null` when the feed says unknown or leaves the cell blank |
| `gpuRequired` | boolean/null | Whether the candidate needs a GPU; `null` for `unknown` or trend rows |
| `hasDockerfile` | boolean/null | Whether the project ships a Dockerfile; `null` for trend rows |
| `pmDecision` | string | PM decision text; status is derived from `Approve`, `Decline`, `Revisit`, or empty |

`data/ai-catalyst/index.json` contains the available month list and candidate
counts, plus the last attempt: `lastSynced` advances when at least one month
was written, `lastAttemptedAt` records when a run last started, and `lastError`
holds the failure summary (or `null`). Adding a new month adds one board file
and one index entry. A board sync refreshes discovered months in place, so the
board file and its `lastSynced` value represent the latest feed snapshot rather
than an immutable historical record.

Repository files under `fixtures/ai-catalyst/` are deterministic mock data for
demo mode and tests; production deployments read the corresponding board rows
from the POC Explorer feed during sync.

---

## AI Catalyst Showcase Data — `data/ai-catalyst/showcase/showcase-data.json`

Synced from the POC Explorer feed via the ai-catalyst module (showcase feature). Contains all showcase entries and strategy pillar definitions.

```json
{
  "fetchedAt": "2026-06-22T10:00:00Z",
  "pillars": [
    {
      "pillarKey": "model-inference",
      "title": "Model Inference",
      "shortTitle": "Inference",
      "summary": "Scalable serving of AI/ML models in production",
      "sortOrder": 1,
      "color": "#3b82f6",
      "visualUrl": ""
    }
  ],
  "entries": [
    {
      "slug": "vllm-serving",
      "title": "vLLM Model Serving",
      "status": "active",
      "sortOrder": 1,
      "shortSummary": "High-performance LLM inference serving.",
      "customerProblem": "Problem statement text.",
      "solutionSummary": "Solution description text.",
      "capabilityTags": ["model-serving", "gpu-optimization"],
      "customerNeedTags": ["low-latency-inference"],
      "strategyPillarKey": "model-inference",
      "lineage": "pure-open-source",
      "openshiftStory": "",
      "openSourceStory": "Upstream contribution details.",
      "ubiStory": "",
      "demoVideoUrl": "https://youtube.com/watch?v=...",
      "posterImageUrl": "",
      "githubUrl": "https://github.com/org/repo",
      "quayUrl": "",
      "blogUrl": "",
      "orgPulseUrl": "",
      "otherResourceUrls": "",
      "mermaidSource": "flowchart LR\n  A --> B",
      "searchKeywords": ["vllm", "inference"],
      "knownGoodWith": ["RHEL AI"],
      "salesNotes": "Sales positioning notes."
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `fetchedAt` | ISO string | Timestamp of last successful sync |
| `pillars[].pillarKey` | string | Unique identifier (e.g., `model-inference`, `agentic-ai`) |
| `pillars[].title` | string | Full display name |
| `pillars[].shortTitle` | string | Compact label for filters, chart legends, and badges; optional |
| `pillars[].summary` | string | Description shown on catalog pillar tiles |
| `pillars[].sortOrder` | number | Display order |
| `pillars[].color` | string | Optional six-digit hex color used by charts and category indicators |
| `pillars[].visualUrl` | string | Optional banner image URL |
| `entries[].slug` | string | URL-safe unique identifier |
| `entries[].status` | string | `active`, `draft`, or `archived` |
| `entries[].sortOrder` | number | Display order |
| `entries[].strategyPillarKey` | string | References `pillars[].pillarKey` |
| `entries[].lineage` | string | `pure-open-source`, `openshift-oriented`, or `both` |
| `entries[].capabilityTags` | string[] | Technical capability tags |
| `entries[].customerNeedTags` | string[] | Customer need tags |
| `entries[].searchKeywords` | string[] | Additional search terms |
| `entries[].knownGoodWith` | string[] | Compatible products |
| `entries[].githubUrl` | string | Pipe-separated GitHub repo URLs |
| `entries[].quayUrl` | string | Pipe-separated Quay repo URLs |
| `entries[].otherResourceUrls` | string | Pipe-separated misc resource URLs |
| `entries[].mermaidSource` | string | Mermaid diagram source (rendered on detail page) |

Pillar keys are stable identifiers used by both board candidates (`category`)
and showcase entries (`strategyPillarKey`). New pillars are added to the
producer's `strategy_pillars` feed rows and synced into the stored copy;
display titles, short titles, summaries, and colors may change without
renaming the key. If a board references a key that is not yet in the registry,
the UI keeps the candidate visible with a generated label and fallback color.

Showcase list fields accept native arrays of strings. Comma-space-separated
strings and legacy pipe-separated strings are also supported. Invalid known
cell shapes fail the refresh before replacing stored or cached data.

Board and showcase responses intentionally use different pillar scopes:

- A monthly board response includes only pillar keys represented by candidates
  in that complete board. This catalog is independent of the requested board
  filters, so filtering candidates never removes a pillar tile needed to
  describe the selected month.
- Showcase list and detail responses use the configured pillar catalog, which
  includes pillars with zero showcase entries. Entry references that arrive
  before their metadata row are synthesized with a humanized title and a
  deterministic fallback color.

---

## OKR Hub — Feature Delivery Accuracy

### Config: `okr-hub/feature-delivery-config.json`

```json
{
  "releases": [
    {
      "name": "Release 3.4",
      "products": [
        { "version": "rhoai-3.4", "freezeDate": "2026-03-01", "releaseDate": "2026-05-14" },
        { "version": "rhelai-3.4", "freezeDate": "2026-02-15", "releaseDate": "2026-03-19" },
        { "version": "rhaii-3.4", "freezeDate": "2026-02-15", "releaseDate": "2026-03-19" }
      ]
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `releases[].name` | string | Display name for the release group |
| `releases[].products[].version` | string | Jira version name used in Target Version and Fix Version queries |
| `releases[].products[].freezeDate` | ISO date string | Planning freeze cutoff date for committed feature count |
| `releases[].products[].releaseDate` | ISO date string | GA date for the product version |

### Response: `GET /api/modules/okr-hub/reports/feature-delivery`

```json
{
  "releases": [
    {
      "name": "Release 3.4",
      "products": [
        { "version": "rhoai-3.4", "freezeDate": "2026-03-01", "releaseDate": "2026-05-14", "committed": 42, "delivered": 38, "accuracy": 90 }
      ],
      "committed": 42,
      "delivered": 38,
      "accuracy": 90
    }
  ],
  "summary": { "committed": 42, "delivered": 38, "accuracy": 90 }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `releases[].products[].committed` | number | Feature count with Target Version set before freeze date |
| `releases[].products[].delivered` | number | Feature count with Fix Version set to this version |
| `releases[].products[].accuracy` | number | `round(delivered / committed * 100)`, 0 if committed is 0 |
| `summary.committed` | number | Total committed across all releases |
| `summary.delivered` | number | Total delivered across all releases |
| `summary.accuracy` | number | Overall accuracy percentage |

---

## Releases — Release Readiness (`data/releases/release-readiness/{version}.json`)

Produced by `fetch_release_metrics.py` in `rhods-qe-tools`. Pushed to the app
via `POST /api/modules/releases/release-readiness/upload`. Keyed by sanitized
version string (spaces and special chars replaced with `_`).

```json
{
  "version": "rhoai-3.5.EA2",
  "generated_at": "2026-07-01T10:00:00Z",
  "summary": { "total_work": 120, "work_done": 96, "work_in_progress": 15, "work_remaining": 9, "progress_pct": 80 },
  "director_summary": {
    "overall_pct": 75,
    "gate_statuses": [
      { "gate": "Product Sign Off", "done": 8, "total": 10, "pct": 80, "rag": "AMBER" }
    ],
    "test_timeline": [
      { "epic_key": "RHOAIENG-70001", "name": "Nightly", "done": 12, "total": 12, "pct": 100, "rag": "GREEN" }
    ]
  },
  "component_readiness": { "all_components": ["TestOps"], "phases": [] },
  "product_blockers": { "total_open": 2, "components": [], "jql_url": "..." },
  "open_issues_to_validate": { "total": 5, "jql_url": "..." },
  "tfa_signoff_done": 18,
  "tfa_signoff_total": 21,
  "tfa_signoff_jql_url": "...",
  "version_variants": ["rhoai-3.5.EA2", "3.5 EA2 RHOAI RELEASE"],
  "release_schedule": {
    "version": "rhoai-3.5.EA2",
    "ga_date": "2026-05-01",
    "code_freeze_date": "2026-02-24",
    "rc1_build_date": "2026-03-03",
    "rc2_build_date": "2026-03-17",
    "status": "Upcoming",
    "pp_url": "..."
  },
  "release_cycle_metrics": {
    "code_freeze_date": "2026-02-24",
    "phases": [
      {
        "phase": "RC1 Builds Testing",
        "epic_key": "RHOAIENG-68791",
        "build_ready_date": "2026-03-03",
        "days_since_code_freeze": 5,
        "test_started_date": "2026-03-04",
        "days_to_test_started": 1,
        "test_finished_date": "2026-03-13",
        "days_to_test_finished": 8,
        "tfas_passed_date": "2026-03-05",
        "days_to_tfas_passed": 2,
        "tfas_triaged_date": "2026-03-11",
        "days_to_tfas_triaged": 6,
        "blockers_resolved_date": "2026-03-12",
        "days_to_blockers_resolved": 7
      },
      {
        "phase": "RC2 Builds Testing",
        "epic_key": "RHOAIENG-68813",
        "build_ready_date": "2026-03-17",
        "days_since_code_freeze": 15,
        "test_started_date": "2026-03-18",
        "days_to_test_started": 1,
        "test_finished_date": null,
        "days_to_test_finished": null,
        "tfas_passed_date": "2026-03-19",
        "days_to_tfas_passed": 2,
        "tfas_triaged_date": null,
        "days_to_tfas_triaged": null,
        "blockers_resolved_date": null,
        "days_to_blockers_resolved": null
      }
    ]
  },
  "breakdowns": {}
}
```

| Field | Type | Description |
|-------|------|-------------|
| `release_cycle_metrics.code_freeze_date` | `string \| null` | `YYYY-MM-DD` from Product Pages |
| `release_cycle_metrics.phases[].phase` | `string` | Test-phase Epic summary from Jira (e.g. `"RC1 Builds Testing"`, `"Nightly Build Wk2 - Jun 22"`) |
| `release_cycle_metrics.phases[].epic_key` | `string` | Jira Epic key (e.g. `"RHOAIENG-68791"`) |
| `release_cycle_metrics.phases[].build_ready_date` | `string \| null` | `YYYY-MM-DD`; source: manual override, PP schedule task matching the RC label, or Jira epic Done date |
| `release_cycle_metrics.phases[].days_since_code_freeze` | `number \| null` | Working days (Mon–Fri) between `code_freeze_date` and `build_ready_date`; `null` if either is unknown |
| `release_cycle_metrics.phases[].test_started_date` | `string \| null` | Jira test-phase epic first became active (proxy: `updated` timestamp) |
| `release_cycle_metrics.phases[].days_to_test_started` | `number \| null` | Working days from `build_ready_date` to `test_started_date` |
| `release_cycle_metrics.phases[].test_finished_date` | `string \| null` | Jira test-phase epic Done (`resolutiondate` or `updated`) |
| `release_cycle_metrics.phases[].days_to_test_finished` | `number \| null` | Working days from `build_ready_date` to `test_finished_date` |
| `release_cycle_metrics.phases[].tfas_passed_date` | `string \| null` | Max `updated` among TFA tasks when ALL reached In Progress or Done; `null` if any still New |
| `release_cycle_metrics.phases[].days_to_tfas_passed` | `number \| null` | Working days from `build_ready_date` to `tfas_passed_date` |
| `release_cycle_metrics.phases[].tfas_triaged_date` | `string \| null` | Max `updated` among TFA tasks when ALL reached Done; `null` if any not Done |
| `release_cycle_metrics.phases[].days_to_tfas_triaged` | `number \| null` | Working days from `build_ready_date` to `tfas_triaged_date` |
| `release_cycle_metrics.phases[].blockers_resolved_date` | `string \| null` | Max `resolutiondate` across all resolved blockers; `null` if any open blockers remain |
| `release_cycle_metrics.phases[].days_to_blockers_resolved` | `number \| null` | Working days from `build_ready_date` to `blockers_resolved_date` |
| `release_schedule.rc1_build_date` | `string \| null` | New field added to `release_schedule`; PP schedule task date for RC1 build milestone |
| `release_schedule.rc2_build_date` | `string \| null` | PP schedule task date for RC2 build milestone |

**Notes:**
- All day counts use Mon–Fri only (no public holidays excluded).
- Dates are proxies from Jira `updated` timestamps; they represent when Jira recorded the transition, not the exact moment it occurred.
- The TFA and blocker dates are release-level (not per-RC); the same date appears in each phase with different `days_to_*` values.
- `null` means the milestone has not occurred or data is unavailable; the dashboard renders `—` for null.

---

### `releases/aipcc-milestones.json`

Cached AIPCC milestone schedule normalized from the `tpm_source_of_truth` Google Sheet. Each release contains named phases, and each phase contains milestones with ISO `startDate` and `targetDate` values. The file also records `fetchedAt`, source metadata, and the total `milestoneCount`.

The Releases module reads the sheet through Org Pulse's shared Google Sheets client and the platform Google service account mounted at `GOOGLE_SERVICE_ACCOUNT_KEY_FILE`. Administrators can refresh on demand through `POST /api/modules/releases/aipcc-milestones/refresh`. GET requests use a 15-minute freshness window; after that window they attempt a live refresh. If Google Sheets is temporarily unavailable, the GET endpoint serves the stored copy with `cacheStatus: "stale"`.

---

### `releases/planning/jira-plan.json`

Demo fixture for the read-only **Releases > Plan > Jira Plan** tab. Production
does not persist this payload; the API composes it live from Jira and the
fixture mirrors that response for demo mode.

```json
{
  "plan": {
    "id": "5187",
    "scenarioId": "5190",
    "viewId": "7542",
    "name": "RHAI Outcome to Feature Prioritization",
    "url": "https://redhat.atlassian.net/jira/plans/5187/scenarios/5190/timeline?vid=7542",
    "project": "RHAISTRAT",
    "sentinelKey": "RHAISTRAT-2921"
  },
  "sentinelKey": "RHAISTRAT-2921",
  "generatedAt": "2026-11-04T15:00:00.000Z",
  "outcomes": [
    {
      "key": "RHAISTRAT-3004",
      "rank": 1,
      "summary": "Deliver a Production-Ready, Praxis-Native AI Gateway",
      "issueType": "Outcome",
      "status": "New",
      "statusCategory": "To Do",
      "priority": "Blocker",
      "assignee": "Christopher Ferreira",
      "reporter": "Christopher Ferreira",
      "productManager": "Christopher Ferreira",
      "components": [],
      "targetVersions": ["3.7 GA RHOAI RELEASE"],
      "fixVersions": [],
      "releaseType": null,
      "team": null,
      "labels": ["Priority-Outcome-3.7"],
      "project": "RHAISTRAT",
      "created": null,
      "updated": null,
      "url": "https://redhat.atlassian.net/browse/RHAISTRAT-3004"
    }
  ],
  "childrenByOutcome": {
    "RHAISTRAT-3004": []
  }
}
```

`outcomes` is ordered by Jira Rank and stops before `sentinelKey`; the marker
itself and Outcomes below it are omitted. `childrenByOutcome` is demo-only and
backs the expand action by returning direct open child work items. The live
endpoints are `GET /api/modules/releases/planning/jira-plan` and
`GET /api/modules/releases/planning/jira-plan/outcomes/{key}/children`.

---

---

## Usage Tracking (`data/usage/`)

The usage-tracking platform extension stores pseudonymized usage analytics data. User IDs are HMAC-SHA256 hashes of the user email and are stable for a given key.

**Ingestion limits:** Each request accepts at most 100 events. Each user is capped at 2,000 events per day; requests beyond the quota are rejected (429) or partially accepted.

**Retention:** Event files and dated reports older than 30 days are automatically deleted during the daily report generation cycle.

### Event Files: `usage/events-{YYYY-MM-DD}.jsonl`

Daily append-only JSONL files. Each line is a JSON object:

```json
{"ts":"2026-10-12T10:00:00.000Z","module":"ai-impact","view":"autofix","action":"view","target":null,"userId":"hmac:a1b2c3...","persona":"developer","org":"rhai"}
```

| Field | Type | Description |
|-------|------|-------------|
| `ts` | string | ISO 8601 timestamp (server time) |
| `module` | string | Module slug (e.g., `ai-impact`, `releases`) |
| `view` | string | View identifier within the module |
| `action` | string | One of: `view`, `tab-switch`, `filter`, `search`, `drill-down`, `button-click`, `external-link`, `navigate` |
| `target` | string\|null | Action target, truncated to 100 chars |
| `userId` | string | HMAC-SHA256 pseudonymized user ID (`hmac:` prefix) or `anonymous` |
| `persona` | string\|null | Resolved persona (e.g., `developer`, `engineering-manager`, `other`) |
| `org` | string\|null | Organization context |

### Reports: `usage/report-latest.txt` and `usage/report-{YYYY-MM-DD}.txt`

Plain text usage reports generated daily (24h refresh cadence). Contains summary stats, per-module breakdown, AI Impact breakdown, per-persona breakdown, AI Impact × persona cross-tab, navigation flows, and measurement gaps.

Report sections (in order):

| Section | Description |
|---------|-------------|
| `SUMMARY` | Total visits, interactions, unique users, and date range |
| `BY MODULE` | Per-module visits, interactions, and unique user counts |
| `AI IMPACT BREAKDOWN` | Per-view visits, interactions, and unique users within the `ai-impact` module |
| `BY PERSONA` | Per-persona visits, interactions, and unique user counts |
| `AI IMPACT x PERSONA` | Cross-tab matrix of AI Impact view visits broken down by persona. Rows are personas (sorted by total visits descending), columns are AI Impact view IDs. Only present when AI Impact view events exist in the period |
| `AI IMPACT NAVIGATION FLOWS` | Top 10 cross-view navigation transitions within AI Impact (e.g., `rfe-review → feature-review`), sorted by count |
| `MEASUREMENT GAPS` | Modules with no tracking data in the period |

### Persona Map: `usage/persona-map.json`

Title-to-persona mapping configuration:

```json
{
  "Software Engineer": "developer",
  "Senior Software Engineer": "developer",
  "Engineering Manager": "engineering-manager"
}
```

Keys are job titles (matched from the team registry). Values are persona slugs. Unmapped titles resolve to `other`.

### HMAC Key: `usage/hmac-key.txt`

Auto-generated HMAC key fallback (plain hex string). Created on first use when `USAGE_TRACKING_HMAC_KEY` env var is not set. Persisted across restarts for stable user correlation. Operators should set the env var in production rather than relying on this file.

## Fixture Rules

The `fixtures/` directory provides read-only demo data used when `DEMO_MODE=true`. These rules prevent data format drift:

1. **Fixtures must match production JSON structure.** When the backend changes how it writes a data file, update the corresponding fixture to use the same shape.
2. **Test mocks should match production format.** Unit test mock data (e.g., in `__tests__/`) should use the production JSON structure as the primary format. Add separate backward-compatibility tests if old formats need to be supported.
3. **Verify against real data.** If you're unsure of a data file's format, check the actual files in `data/` (symlinked from the main worktree) rather than trusting fixtures alone.

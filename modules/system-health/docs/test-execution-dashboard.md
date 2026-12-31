# System Health — Test Execution Dashboard (`data/system-health/test-execution/`)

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
- `runs[].promotion_gate` — optional metadata from `promotion_gate_test_summary.yaml` (`status`, `rhoai_version`, `update_channel`, `cluster_name`, `openshift_version`, optional `ods_build_url`, `quality_gate`, …). `quality_gate` (singular) names which gate's Jenkins job produced the run (e.g. `bvt`); when set, the day panel shows the Jenkins link as "Jenkins <Gate> Tests #N" (`Jenkins Tests #N` otherwise). Absent → no gate suffix.
- `runs[].gates` — optional **array** of BVT gate rows (`cluster-health`, `operator-health`) with `source_status` and `tests` counts matching the YAML; each entry must be an object with non-empty `id` (reject `{}` or non-array `gates` on bulk upload). Optional `state` uses the same enum as `components[].state`.
- `runs[].components[]` — `state` is one of `ready`, `failed`, `blocked`, `unknown`, `not_run`, `not_applicable`; `source_status` mirrors YAML `components.<id>.status` for display. When `state` is `blocked`, the UI shows **Blocked** as the readiness label and `source_status` separately (BVT/YAML). Optional `dsc_component` is the DataScienceCluster `spec.components` path the status came from (e.g. `trustyai`, `aigateway.batchGateway`); the cell caption then reads `DSC <dsc_component>: <source_status>` (legacy payloads: `DSC: <source_status>`).
- **Row identity:** one matrix row per published component (`jira_component`, else `name`). Names come from the **newest** run that has the component (runs ordered by `completed_at`/`started_at`, then `build_number`), so producer renames and remaps take effect without extra rows. When several producer ids share a published component over time, the row binds to the id the newest selected run emits; older days resolve through the shared identity.
- **Heatmap join:** match heatmap row `component` names to `components[].id` by normalizing display names (lowercase, strip non-alphanumeric). The synthetic heatmap row **RHOAI Deployment** maps to gate `operator-health`. Overlay uses each day's `latest_run_id` only (same as the nightly matrix).
- `tests: null` — no observed test results (not zero failures).
- `runs[].quality_gates[]` — optional, nightly BVT runs only: results of the gates that ran for the same nightly build, computed by TRD (`src/nightly_gates.py`; its `docs/nightly-health-data-format.md` is the reference). Each entry has `gate` (`smoke`, `sanity`, `tier1`–`tier3`, `fresh-install`, `upgrade`; unique per run), `build_number`, `build_url`, `result`, `running`, `reason` (why the whole gate has no usable result, else null), `attempts[]` and `components[]` (`id`, `name`, `passed`, `failed`, `skipped`, optional `known_issues` with the Jira keys that were already open for that component when the nightly started). BVT is not listed.
- `runs[].payload` — optional verdict of the build: `verdict` (`candidate`, `in_progress`, `rejected`), `required_gates[]`, `blocking[]` (`gate`, `reason`, `components[]`), `waiting[]` and `known_failures[]` (`gate`, `component`, `issues[]`; not displayed). TRD decides the verdict; Org Pulse only displays it.
- **Malformed `quality_gates` or `payload`:** the upload succeeds, but that run is stored without both fields (its gates show Not reported, and it has no verdict). The response lists such runs in `warnings`, and the server logs them. Any other malformed nightly data refuses the whole upload with a 400.
- `artifacts` — durable refs plus optional browser URLs when verified; null when unavailable.

**UI:** Test Execution Dashboard renders a **date-column matrix**; clicking a date lists all `runs[]` for that day. When a run carries promotion-gate data (`gates[]`, `components[]`, `promotion_gate`, `jira`) and the matrix cells open the day panel (Promotion Gate tab), the day panel shows a status badge (`Passed` / `Failed`, from `promotion_gate.status`), a **BVT gates** block (one row per gate in `gates[]` with its `passed`/`failed`/`skipped` counts) and a **Component tests** block (components with `tests.total > 0`, failures first, with `DSC <dsc_component>` captions and a `passed`/`failed`/`skipped` totals line; also shows `unmapped_components`). The component-tests block is empty until the gate pipeline runs component tests (RHAI-156764, starting with AI Safety).
- **RHOAI Releases tab — RHOAI Nightly Build Stability** (`stream_key: rhoai-nightly-bvt` only): one column per nightly build, newest first, grouped under its date, for the From/To window (default: the last 5 UTC days with a build of the selected version; Newer/Older move by 5 such days, and dates set by hand stay when the version changes). The window can't start before 2026-11-26, the first day with nightly BVT data. Version/Release select the runs shown, matched on `runs[].promotion_gate.rhoai_version` (`3.7.0-ea.1` → 3.7 / EA1, `3.6.0` → 3.6 / GA); there is no "All" and the default is the newest version/release with runs in the last 5 calendar days (else the newest overall). A date without a run of the selected version has no column; the pager says how many there are, and a window without any run shows "No available 3.7 EA1 nightly builds in these dates." instead of the table. Only the date header, with its "More info" link, opens the day panel, which lists that date's runs of the selected version/release and their Jira issues. Hovering (or keyboard-focusing) the RHOAI Deployment cell of a run whose deployment is not ready opens a small card with `runs[].deployment.reason` (one sentence from the BVT summary's `failureReason`, set by TRD), when present. The **Nightly build verdict** row shows `runs[].payload` (a dash when the run has none) with the reasons on hover. Each component cell has one slot per gate: BVT from the run itself, the others from `runs[].quality_gates[]`; a gate without an entry is **Not reported**, or **Blocked** (grey hatching, not red) when it waits for a BVT that failed. A failed test always colors the slot red, known or not. Clicking a cell opens that build's gates for the component, with links to the Jenkins builds of each gate, reruns included. The heatmap, totals and trend chart are not shown on this tab.
- **Promotion Gate tab**: every other stream, with five-day paging over the snapshot and the Test Results Source filter; clicking a date or a cell opens the day panel.

**API:**

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| `GET` | `/api/modules/system-health/quality/test-execution/data` | `system-health:read` | Combined `{ heatmap, components, jira_config, meta, nightly_health, lastUpload }`; `?file=<name>` for a single payload |
| `GET` | `/api/modules/system-health/quality/test-execution/status` | `system-health:read` | Last upload receipt |
| `POST` | `/api/modules/system-health/quality/test-execution/bulk` | `system-health:write` | Push any subset of `heatmap`/`components`/`jira_config`/`meta`/`nightly_health` from the pipeline |

**Upload receipt:** `data/system-health/test-execution/last-upload.json` records `{ uploadedAt, uploadedBy, files }` after each bulk write.

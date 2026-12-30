# Upstream releases

This opt-in Org Pulse module tracks public upstream publications. Demo mode enables it automatically. On phones, collapse the Org Pulse sidebar to make room for the tracker. Enable Upstream Releases in a development instance and open `/#/component-versions/tracker`. The standalone HTML uses the same Vue component and includes a saved snapshot.

## Use the dashboard

Choose All, Stable or Pre-release. Each row shows the two most recently published versions in that channel. Maintenance branches can publish after a higher version. Search covers recorded versions in the selected channel. Open a component to see its timeline across all channels and links to individual releases. Accelerator tags support navigation and do not certify hardware compatibility.

The chart counts recorded releases for the current UTC month and the previous 11 months. The 7-day and 30-day counts include today. The new-release toggle narrows the table and CSV only. Median interval uses up to 10 intervals between distinct UTC release days per component in the selected channel. Concurrent maintenance updates count separately in the chart and once in the interval calculation.

## Next estimated release

The sortable estimate column adds the median interval, rounded to the nearest whole day (half days round up), to the latest UTC publication date. It requires at least four distinct publication days. All combines every publication type, while Stable and Pre-release use only that channel. Open a component for the calculation. These estimates are unofficial and include maintenance releases. If an estimate passes, it stays visible until new data changes the calculation. The CSV includes the selected channel, estimated date and status.

## Source boundaries

- GitHub uses publication timestamps from up to 100 recent release records per repository. Drafts, nightly builds, unrecognized tags and unlabeled previews are excluded. ROCm combines TheRock with legacy ROCm releases.
- CUDA Toolkit uses the first non-yanked PyPI upload for each NVIDIA cuda-toolkit metapackage version. Its link opens package details.
- Python uses the Python.org release API. The browser cannot fetch this feed directly because the API lacks cross-origin support.
- Each component retains at most 60 matching records. Older months may be incomplete. The date shown in a row is the source publication date. The check time in its details describes when the data was fetched.

Refresh sources requests the public GitHub and PyPI feeds without credentials. Updates last for the browser session. A failed request retains the last available entries and displays a warning. Rebuild the snapshot for durable updates and Python refreshes.

## Build and verify

Run from the repository root using Node 22.12+ with project dependencies installed. The first command requires network access and replaces the saved snapshot only after all feeds succeed. Omit it for an offline build.

```sh
node modules/component-versions/refresh.mjs
node modules/component-versions/preview.mjs /tmp/component-versions.html
CI=1 TRACKER_PREVIEW=file:///tmp/component-versions.html npx playwright test tests/integration/component-versions.spec.js --reporter=list
```

Without TRACKER_PREVIEW the tests use an enabled module in the configured Org Pulse instance.

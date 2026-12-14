# Secrets Reference

All secrets used by Org Pulse, organized by platform group and module. Existing
OpenShift Secret objects and `.env` files continue to work, but a Secret key only
reaches a container when the deployment wiring injects it — see the ai-catalyst
section for a key this repo wires through the environment overlay.

## Platform Secret Groups

These secrets are shared across multiple modules. Modules declare which groups they need in `module.json > secrets.platform`.

### Jira (`jira`)

Used by: team-tracker, releases, ai-impact

| Env Var | Required | Description |
|---------|----------|-------------|
| `JIRA_EMAIL` | Yes | Jira account email (@redhat.com) |
| `JIRA_TOKEN` | Yes | Jira Cloud API token |

### GitHub (`github`)

Used by: team-tracker, ai-impact, system-health, product-builds (PMC release workflows)

**Preferred: GitHub App authentication** — generates short-lived installation
tokens that auto-expire after 1 hour. Higher rate limits (12,500 GraphQL +
15,000 REST vs 5,000 each for a PAT).

| Env Var | Required | Description |
|---------|----------|-------------|
| `GITHUB_APP_ID` | No | GitHub App ID (via ConfigMap) |
| `GITHUB_APP_PRIVATE_KEY` | No | RSA private key PEM content (via `team-tracker-secrets`) |
| `GITHUB_APP_INSTALLATION_ID` | No | Installation ID for the target org (via ConfigMap) |
| `GITHUB_TOKEN` | No | Classic PAT with `read:user` scope (local dev fallback when App vars are not set) |

If all three `GITHUB_APP_*` vars are set, the backend generates installation
tokens automatically and `GITHUB_TOKEN` is ignored. If App auth fails at
startup, falls back to `GITHUB_TOKEN` if set.
For product-builds, grant the installation access to
`red-hat-data-services/aipcc-product-management-configs` with Contents: read
and Pull requests: read permissions.

### GitLab (`gitlab`)

Used by: team-tracker, ai-impact

| Env Var | Required | Description |
|---------|----------|-------------|
| `GITLAB_TOKEN` | No | GitLab PAT with `read_api` scope |

### IPA LDAP (`ipa`)

Used by: team-tracker

| Env Var | Required | Description |
|---------|----------|-------------|
| `IPA_BIND_DN` | No | LDAP bind DN for IPA roster sync |
| `IPA_BIND_PASSWORD` | No | LDAP bind password |

### Google (`google`)

Used by: team-tracker

| Env Var | Required | Description |
|---------|----------|-------------|
| `GOOGLE_SERVICE_ACCOUNT_KEY_FILE` | No | Path to Google SA JSON key (volume-mounted) |

## Module-Specific Secrets

### team-tracker

| Env Var | Required | Description |
|---------|----------|-------------|
| `GITLAB_CEE_REDHAT_DOCS_TOKEN` | No | GitLab PAT for internal documentation instance |

Dynamic secrets: `GITLAB_*_TOKEN` — per-instance GitLab tokens configured via Settings UI.

### releases

| Env Var | Required | Group | Description |
|---------|----------|-------|-------------|
| `PRODUCT_PAGES_CLIENT_ID` | No | auth | OAuth client ID for Product Pages |
| `PRODUCT_PAGES_CLIENT_SECRET` | No | auth | OAuth client secret for Product Pages |
| `PRODUCT_PAGES_TOKEN` | No | auth (exclusive) | Personal token fallback for local dev |
| `FEATURE_TRAFFIC_GITLAB_TOKEN` | No | | GitLab PAT for CI artifact fetching |
| `SMARTSHEET_API_TOKEN` | No | | SmartSheet API token for release discovery |

### ai-catalyst

| Env Var | Required | Description |
|---------|----------|-------------|
| `POC_EXPLORER_FEED_URL` | No | Base URL for the POC Explorer board/run feeds (defaults to `https://pocexplorer.redhataicatalyst.com`) |
| `POC_EXPLORER_FEED_TOKEN` | Yes | Bearer token for all POC Explorer feed endpoints (minted by the POC Explorer operators) |
| `POC_EXPLORER_SHOWCASE_FEED_URL` | No | Base URL for the POC Explorer showcase feed (defaults to `https://showcase.redhataicatalyst.com`) |

Non-secret flag: `POC_EXPLORER_ALLOW_LOOPBACK=1` (plain environment variable for
local development and integration stubs) permits loopback feed URLs; fail-closed
by default.

Feed-URL overrides saved in the module settings UI only sync when their origin
is operator-approved (`POC_EXPLORER_FEED_URL` / `POC_EXPLORER_SHOWCASE_FEED_URL`
or the documented defaults); any other origin fails closed at save time. A base
URL must not embed credentials or a query/fragment.

Feed requests use the deployment's `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`
(the production backend's ArgoCD-injected corporate proxy), like the
workflow-validation OpenSearch client. Loopback stubs stay direct.

`POC_EXPLORER_FEED_TOKEN` is provisioned into the `team-tracker-secrets` Secret
by the environment's GitOps/Vault administrator and is injected into the backend
container from that Secret by the AI Engineering overlay
(`deploy/openshift/overlays/ai-eng/backend-secrets-patch.yaml`); creating the
Secret key alone does not expose it to the backend. The injection is
`optional: true`, so a cluster without the key still rolls out, and the module
stays unconfigured and fails closed until the token is present. Environments
that do not use the AI Engineering overlay must add an equivalent
`secretKeyRef`. The two URL secrets keep their documented defaults and need no
injection.

### ai-impact

| Env Var | Required | Description |
|---------|----------|-------------|
| `GITLAB_CEE_REDHAT_DOCS_TOKEN` | No | GitLab PAT for internal documentation instance |

### workflow-validation

`WORKFLOW_VALIDATION_OPENSEARCH_URL` is non-secret configuration supplied through `.env` or the
environment-specific `team-tracker-config` ConfigMap. It is intentionally not
set in the shared AI Engineering overlay.

Authorized Org Pulse administrators can override the non-secret OpenSearch URL and
the module-scoped `HTTP_PROXY` / `HTTPS_PROXY` values in **Settings → Workflow
Validation**. GitOps values remain the fallback defaults. Proxy values apply only
to Workflow Validation's backend OpenSearch requests, never globally. Do not put
credentials in URLs or proxies; OpenSearch username and password remain Vault-only.

| Env Var | Required | Description |
|---------|----------|-------------|
| `WORKFLOW_VALIDATION_OPENSEARCH_USERNAME` | Production | Read-only OpenSearch HTTP Basic username; omit only for an unauthenticated local POC |
| `WORKFLOW_VALIDATION_OPENSEARCH_PASSWORD` | Production | Read-only OpenSearch HTTP Basic password; omit only for an unauthenticated local POC |

## OpenShift Deployment

All secrets are stored in a single `team-tracker-secrets` Secret object. See `deploy/OPENSHIFT.md` for creation commands.

```bash
# Create the secret
oc create secret generic team-tracker-secrets \
  -n team-tracker \
  --from-literal=JIRA_EMAIL=you@redhat.com \
  --from-literal=JIRA_TOKEN=your-jira-api-token

# Patch to add optional secrets
oc patch secret team-tracker-secrets -n team-tracker \
  --type merge \
  -p '{"stringData":{"GITHUB_TOKEN":"your-token"}}'

# GitHub App auth (preferred for production) — add PEM key to the same secret
oc patch secret team-tracker-secrets -n team-tracker \
  --type merge \
  -p "{\"stringData\":{\"GITHUB_APP_PRIVATE_KEY\":\"$(cat /path/to/key.pem)\"}}"
```

The backend deployment (`deploy/openshift/base/backend-deployment.yaml`) maps each secret key to an env var via `secretKeyRef` with `optional: true` for non-required secrets.

### Volume-Mounted Secrets

| Secret | Mount Path | Description |
|--------|-----------|-------------|
| `google-sa-key` | `/etc/secrets/google-sa-key.json` | Google service account key |

## Configuration Variables (Not Secrets)

These are non-sensitive configuration values that remain as plain env vars (in ConfigMap or `.env`). They are **not** managed by the secrets system:

`DEMO_MODE`, `NODE_ENV`, `API_PORT`, `JIRA_HOST`, `GITLAB_BASE_URL`, `JIRA_STORY_POINTS_FIELD`, `PRODUCT_PAGES_BASE_URL`, `SMARTSHEET_SHEET_ID`, `UPSTREAM_PULSE_API_URL`, `PRODUCT_BUILDS_API_URL`, `WORKFLOW_VALIDATION_OPENSEARCH_URL`, `AUTH_EMAIL_DOMAIN`, `ADMIN_EMAILS`, `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`

## Diagnostics

- **Startup**: The SecretRegistry logs warnings for missing required secrets at startup
- **Admin API**: `GET /api/admin/secrets/status` returns configured/missing status (never actual values)
- **Validation**: `POST /api/admin/secrets/validate` runs registered connectivity validators
- **Must-gather**: The diagnostic bundle includes `bundle.secrets` with full status

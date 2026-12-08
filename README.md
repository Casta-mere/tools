# Tools

A collection of small utility scripts.

## Setup

Run `./setup.sh` to install Claude commands, skills, and npm dependencies.

Then configure credentials for each tool:

### `grafana/`

Copy `.env.template` to `.env` and fill in:
| Variable | Description |
|----------|-------------|
| `GRAFANA_URL_DEV` | Dev Grafana base URL |
| `GRAFANA_URL_PROD` | Prod Grafana base URL |
| `GRAFANA_TOKEN_DEV` | Dev Grafana API token |
| `GRAFANA_TOKEN_PROD` | Prod Grafana API token |

### `mongo/`

Copy `.env.template` to `.env` and fill in:
| Variable | Description |
|----------|-------------|
| `MONGO_URL_DEV` | Dev MongoDB connection string |
| `MONGO_URL_PROD` | Prod MongoDB connection string |
| `MONGO_URL_LOCAL` | Local MongoDB connection string (e.g. `mongodb://localhost:27017`) |

### `couchdb/`

Copy `.env.template` to `.env` and fill in:
| Variable | Description |
|----------|-------------|
| `COUCH_URL_DEV` | Dev CouchDB API base URL (no `/_utils` path) |
| `COUCH_URL_PROD` | Prod CouchDB API base URL |
| `COUCH_USER_DEV` / `COUCH_PASSWORD_DEV` | Dev basic-auth credentials |
| `COUCH_USER_PROD` / `COUCH_PASSWORD_PROD` | Prod basic-auth credentials |

### `firebase/`

Add service account JSON files to `firebase/`:

- `firebaseKey-dev.json` — dev Firebase service account
- `firebaseKey-prod.json` — prod Firebase service account

### `hrm/`

Requires GitHub CLI installed and authenticated:

```sh
brew install gh && gh auth login
```

### `k8s/`

Requires `kubectl` with the Twingate EKS contexts (`twingate-dev-eks-api-server`, `twingate-prod-eks-api-server`), Twingate connected, and `jq`. No credentials stored in the repo.

## Firebase (`firebase/`)

Firebase Admin SDK utilities for user management:

- **phoneNumber.js** — Look up users by phone number or list all users
- **updateUser.js** — Update user display name, email, or role
- **findFirstDuplicate.js** — Query Firebase Auth creation times for UIDs in duplicate-phone groups to find when duplicates first appeared

All scripts support `--prod` flag to target the production Firebase project. See [firebase/README.md](firebase/README.md) for detailed usage.

## Mongo (`mongo/`)

MongoDB utilities for querying and updating data:

- **index.js** — List available databases
- **query.js** — Run find queries against a collection
- **update.js** — Preview and apply MongoDB updates safely
- **portal-user.js** — Resolve a portal user's full permission chain (Users → PermissionUsers → PermissionAssignments → PermissionSets)
- **sync-to-local.js** — Copy collections from DEV or PROD (`--prod`) to local MongoDB (drop & replace)
- **sync-feedme-roles.js** — Copy hr-backend's FeedMe roles (`FeedmeRoles`) from one dev country to the others, add-only: roles a country lacks are added, and roles it already has, or only it has, are left alone. `--from` defaults to MY and `--to` to every other dev country. It prints the plan unless `--apply` is given. Dev only: it refuses `--prod` and `--local`. Tests: `node --test sync-feedme-roles.test.js`
- **backup-user.js** — Back up Users, PermissionUsers, and PermissionAssignments docs for given UIDs to a JSON file
- **find-duplicates.js** — Find `companyDB.Users` docs sharing a phoneNumber or email
- **generate-duplicates-report.js** — Turn find-duplicates output (piped via stdin) into an HTML report

## CouchDB (`couchdb/`)

Read-only CouchDB utilities (sync-internal servers):

- **index.js** — List databases; connection module with basic auth and `--prod` / `--region <code>` support
- **query.js** — Fetch a doc by `_id`, list docs by `_id` prefix (`--prefix role_`), run Mango `_find` selectors, or list docs via `_all_docs`

## HRM (`hrm/`)

HRM version lookup utilities:

- **hrmVersion.js** — Fetch HRM frontend versions (portal manifests), backend service image tags from gitops-apps (`hr-backend`, `audit-service`, `fm-hrm`) for dev or prod, plus the Go module versions (`go-permission`, `go-actionguard`) from hrm-service git tags, and resolve the git branch each version was published from (via hrm-service publish/deploy workflow runs; `--no-branch` to skip). A service with no manifest in an environment reports `version: null` with a note instead of failing.

## Grafana (`grafana/`)

Grafana connection utilities:

- **connect.js** — Test Grafana connectivity and query Grafana HTTP APIs
- **fetchLogs.js** — Export service logs from a Loki datasource to `.log` or JSONL files (writes to `data/grafana/` by default)
- **listResources.js** — List datasources, folders, and dashboards

See [grafana/README.md](grafana/README.md) for detailed usage.

## Emulator (`emulator/`)

Android emulator utilities (requires `adb`, no credentials):

- **fix-time.sh** — Sync the emulator clock to real time via NTP force-refresh. Fixes the stale quickboot-snapshot clock that makes FeedMe POS refuse to boot with "This Device has incorrect time". Works on production images (no root needed), no emulator restart required.

## Kubernetes (`k8s/`)

Helpers for the FeedMe EKS clusters (requires `kubectl` + Twingate, `jq`):

- **refresh-secret.sh** — Force External Secrets Operator to re-pull an ExternalSecret from AWS Secrets Manager now, by bumping its one-shot `force-sync` annotation. Shows the Secret keys before/after and which Deployments pick the change up automatically (reloader) or need a rollout restart. `--prod`, `--region <cc>`, `--name <es>`, `--check` (read-only). See [k8s/README.md](k8s/README.md).

## Weekly summary (`weekly-summary/`)

Helper for the `weekly-summary` skill (requires `gh`, no credentials):

- **claude-sessions.js** — Parse local Claude Code session history from the past N days (`--days N`) into per-project summaries

## Custom commands (`.claude/commands/`)

- **hrm-version** — Look up HRM frontend (`mf-hrm-portal`, `hrm-permission`, `hrm-actionguard`), backend (`hr-backend`, `audit-service`, `fm-hrm`), and Go module versions for both dev and prod, including the source branch each version was published from (marked `(latest)` when that commit is still the branch tip)
- **mongo** — Query MongoDB databases and collections
- **mongo-update** — Update MongoDB documents with preview and confirmation; includes permission-aware workflow for portal users
- **portal-user** — Look up portal users with full permission resolution (Users → PermissionUsers → PermissionAssignments → PermissionSets)
- **grafana** — Connect to Grafana and query Grafana HTTP APIs
- **mongo-sync** — Copy MongoDB collections from dev or prod to local with confirmation workflow
- **couchdb** — Query CouchDB (read-only): list databases or fetch documents
- **emulator-time** — Sync the Android emulator clock to real time (fixes stale quickboot-snapshot clock that blocks POS boot)
- **secret-refresh** — Force External Secrets Operator to re-pull a Secret from AWS Secrets Manager now (ArgoCD sync alone never does this); dev by default, prod with confirmation

## Custom skills (`.claude/skills/`)

- **firebase** — Firebase user management helpers for user lookup and updates
- **mongo-sync** — Copy and dump MongoDB collections from prod/dev to local
- **dedup-portal-user** — Option A fix for duplicate `companyDB.Users` docs caused by Firebase phone re-linking (back up → migrate PermissionUsers → clear stale phoneNumber → verify)
- **weekly-summary** — Generate a weekly work report in "Dear Team" letter format from GitHub activity and Claude Code sessions (`--days N` to change the lookback window)

## Repository conventions

- Custom `.claude` skills and commands should be reflected in both `README.md` and `CLAUDE.md` once the user confirms the change is wanted.

## License

MIT

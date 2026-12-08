# Tools Repository

A collection of small utility tools.

## Structure

- `firebase/` — Firebase Admin SDK utilities for user management
- `mongo/` — MongoDB connection utilities, query runner, portal-user permission resolver, and a dev-only sync of hr-backend's FeedMe roles across countries (`sync-feedme-roles.js`)
- `hrm/` — HRM version lookup utilities
- `grafana/` — Grafana connectivity and API query utilities
- `couchdb/` — Read-only CouchDB connection and query utilities (sync-internal servers)
- `emulator/` — Android emulator utilities (clock sync via NTP force-refresh)
- `k8s/` — Kubernetes helpers for the FeedMe EKS clusters (force an External Secrets Operator re-pull from AWS Secrets Manager)
- `weekly-summary/` — Weekly work report helper (Claude Code session parser used by the `weekly-summary` skill)
- `data/` — Local-only data files (gitignored). Organised by tool: `data/mongo/`, `data/firebase/`, etc. Scripts that produce output files should write here.
- `.claude/commands/` — Custom slash commands installed by `setup.sh`
- `.claude/skills/` — Custom skills installed by `setup.sh`
- `.claude/memory/` — Persistent memory for this repo (checked in, travels with the repo)

## Current commands

- `hrm-version` — Look up HRM frontend versions from portal (`mf-hrm-portal`, `hrm-permission`, `hrm-actionguard`) and backend service image tags from gitops-apps (`hr-backend`, `audit-service`, `fm-hrm`; `hrm-mcp` is an alias for `fm-hrm`) for both dev and prod, plus Go module versions (`go-permission`, `go-actionguard`) from hrm-service git tags, with the source branch each version was published from (resolved via hrm-service publish/deploy workflow runs or tag/branch containment; `--no-branch` to skip). A service missing a manifest in an env (audit-service in prod, as of 2026-10-20) reports `version: null` with a note.
- `mongo` — Query MongoDB databases and collections
- `mongo-update` — Update MongoDB documents with mandatory preview and confirmation; includes permission-aware workflow for portal users
- `portal-user` — Look up portal users with full permission resolution (Users → PermissionUsers → PermissionAssignments → PermissionSets)
- `grafana` — Connect to Grafana and query Grafana HTTP APIs
- `mongo-sync` — Copy MongoDB collections from dev or prod to local with confirmation workflow
- `couchdb` — Query CouchDB (read-only): list databases or fetch documents by id, `_id` prefix, Mango selector, or `_all_docs`
- `emulator-time` — Sync the Android emulator clock to real time via `emulator/fix-time.sh` (fixes stale quickboot-snapshot clock that blocks POS boot; production images refuse `adb root`, so NTP force-refresh is the only in-place fix)
- `secret-refresh` — Force External Secrets Operator to re-pull an ExternalSecret from AWS Secrets Manager now via `k8s/refresh-secret.sh` (bumps the one-shot `force-sync` annotation; ArgoCD sync never triggers ESO because git is unchanged; dev + `apps-my` + `hr-backend` by default, `--prod` requires confirmation)

## Current skills

- `firebase` — Firebase user management for lookup, listing, and profile or role updates
- `mongo-sync` — Copy and dump MongoDB collections from prod/dev to local using sync-to-local.js
- `dedup-portal-user` — Option A fix for duplicate `companyDB.Users` docs caused by Firebase phone re-linking: back up, migrate PermissionUsers.userId, clear stale phoneNumber
- `weekly-summary` — Generate a weekly work report in the user's team-report style ("Dear Team" letter with Completed and Plans sections) from GitHub activity and Claude Code sessions; supports `--days N` and optional Copilot session summaries

## Conventions

- Firebase scripts support `--prod` flag to switch from dev to production environment
- Firebase service account keys (`firebaseKey*`) are gitignored — never commit them
- Mongo scripts support `--prod` / `--local` flags to switch between dev/prod/local MongoDB URLs. The exception is `sync-feedme-roles.js`: its country-to-database map is dev's, so it refuses both
- Tests, where a script has them, sit next to it as `<script>.test.js` and use Node's built-in runner: `node --test <script>.test.js`
- Mongo connection URLs are stored in `mongo/.env` as `MONGO_URL_DEV`, `MONGO_URL_LOCAL`, and `MONGO_URL_PROD` (gitignored — never commit it)
- k8s scripts support `--prod` (dev is default) and `--region <code>` (namespace `apps-<code>`, default `my`) or `--namespace <ns>`; they use the Twingate kubectl contexts (`twingate-dev-eks-api-server` / `twingate-prod-eks-api-server`), so Twingate must be connected
- CouchDB scripts support `--prod` (dev is default) and `--region <code>` (e.g. `bn` for Brunei; default is Malaysia, no country code). Credentials live in `couchdb/.env` as `COUCH_URL_*`, `COUCH_USER_*`, `COUCH_PASSWORD_*` (gitignored — never commit it). CouchDB tooling is read-only for now.
- Scripts are designed to work both as CLI tools and as importable Node.js modules
- Output files (JSON backups, reports, query dumps) go in `data/<tool>/` — never write data files next to scripts
- Custom `.claude/commands/*.md` and `.claude/skills/*.md` files should use `{{REPO_ROOT}}` in executable paths; `setup.sh` replaces it with the actual repo path during installation
- When a new `.claude` skill or command is added or an existing one is modified and the user approves it, update both `README.md` and `CLAUDE.md` to keep repo documentation aligned

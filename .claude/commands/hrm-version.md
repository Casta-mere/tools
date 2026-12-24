---
allowed-tools: Bash(node:*)
description: Look up HRM frontend, backend, and Go module versions from portal, gitops, and git tags for both dev and prod, with the source branch each version was published from
---

## Your task

The user invoked `/hrm-version` with the following arguments: $ARGUMENTS

Use `{{REPO_ROOT}}/hrm/hrmVersion.js` to fetch HRM versions.

### Execute directory

Run commands from `{{REPO_ROOT}}/hrm`.

### Command

```bash
node {{REPO_ROOT}}/hrm/hrmVersion.js [--no-branch] [mf-hrm-portal hrm-permission hrm-actionguard hr-backend audit-service fm-hrm go-permission go-actionguard]
node {{REPO_ROOT}}/hrm/hrmVersion.js --prod [--no-branch] [mf-hrm-portal hrm-permission hrm-actionguard hr-backend audit-service fm-hrm]
```

### Behavior

1. If `$ARGUMENTS` is empty, run the dev command with no extra target arguments (the default set includes the Go modules), and the prod command with targets `mf-hrm-portal hrm-permission hrm-actionguard hr-backend audit-service fm-hrm` — Go module versions come from git tags and are environment-independent, so skip them on the prod run.
2. If `$ARGUMENTS` includes one or more target names, pass the same target list to both commands, but drop the `go-*` targets from the `--prod` run. If only Go module targets were requested, run the dev command once and skip the prod run entirely.
3. Ignore `prod` and `--prod` in `$ARGUMENTS` because this command should always fetch both environments.
4. Branch resolution is on by default. Pass `--no-branch` only if the user asks to skip branch info (faster).
5. Present the env-split targets (`source: "portal"` / `"gitops-apps"`) as a table with columns: target, dev version, dev branch, prod version, prod branch. A `version: null` cell with a `note` means the service has no manifest in that environment yet; with a `versionError` it means the lookup failed. Either way show `—` for both the version and branch cells and mention the row's `note` or `versionError` below the table.
6. Present the Go modules (`source: "git-tag"`) as a second small table with columns: module, version, branch. Use the `version` field (e.g. `v0.0.2`); show the full `tag` only if the user asks.
7. Format each branch cell from the JSON fields:
   - `branch` with `latest: true` → `<branch> (latest)`
   - `branch` with `branchExists: false` → `<branch> @ <commit> (deleted)`
   - `branch: null` → `?` (mention the `note`/`branchError` below the table if present)
   - otherwise (branch exists but has moved on) → `<branch> @ <commit>`
8. Do not show the source, runId, publishedAt, or publishedBy fields unless the user explicitly asks for more detail.

### Notes

- Supported targets: `mf-hrm-portal`, `hrm-permission`, `hrm-actionguard`, `hr-backend`, `audit-service`, `fm-hrm`, `go-permission`, `go-actionguard`
- An unknown target name is rejected with the supported list. Aliases: the retired name `go-permission-portal-enums` resolves to `go-permission`, and `hrm-mcp` (fm-hrm's app directory and ECR image name) resolves to `fm-hrm`.
- Portal package names may also be passed with the `@feedmepos/` scope.
- Data sources:
  - `feedmepos/portal` branch `ci` (`mf-hrm-portal`, `hrm-permission`, `hrm-actionguard`)
  - `feedmepos/gitops-apps` branch `main`, image tag from `services/<service>/<dev|production>/MY/deploy.yaml` when it sets one, otherwise `services/<service>/<dev|production>/deploy.yaml` (`hr-backend`, `audit-service`, `fm-hrm`)
  - `feedmepos/hrm-service` git tags (`packages/permission/go/v*` for go-permission, `actionguard/lib/v*` for go-actionguard)
- `fm-hrm` is the HRM MCP server for Remy (`apps/hrm-mcp` in hrm-service); its ECR image is named `hrm-mcp` but the k8s/gitops service is `fm-hrm`. `audit-service` is the Go POS audit-log service (`apps/audit-service`).
- Branch resolution for portal/gitops targets correlates the version-bump commit in the manifest repo with the publishing GitHub Actions run in `feedmepos/hrm-service` (`hr-backend.yml`, `audit-service.yml`, `fm-hrm.yml` since RFC-044, with the older `deploy-hr-backend.yml`, `deploy-audit-service.yml`, `deploy-hrm-mcp.yml` / `deploy-hrm-mcp-dev.yml` as fallback, `publish-hrm-*-trusted.yml`); the run's `head_branch`/`head_sha` identify the source branch and commit. `latest` means that commit is still the branch tip.
- Branch resolution for Go module tags checks (in order): is the tagged commit a branch tip, is it contained in `main`/`dev`, or which PR carried it.
- There are two Go modules, not three: `hrm-service#155` (merged 2026-08-31) folded `permission/lib`'s evaluator into `packages/permission/go` as its `casl` subpackage and released it as `v0.1.0` (`portal`/`pos`/`casl`). `permission/lib` is frozen at `v0.0.2` and gets no new tags, so it is no longer reported; the surviving module owns the `go-permission` name.

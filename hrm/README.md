# HRM (`hrm/`)

Fetch HRM-related versions from:

- `feedmepos/portal` package version manifests on branch `ci`
- `feedmepos/gitops-apps` service manifests on branch `main` (image tag from `services/<service>/<dev|production>/MY/deploy.yaml` when it sets one, otherwise `services/<service>/<dev|production>/deploy.yaml`) for `hr-backend`, `audit-service` and `fm-hrm`
- `feedmepos/hrm-service` git tags for the Go modules (`packages/permission/go/v*`, `actionguard/lib/v*`)

Each version is also resolved back to the git branch it was published from
(see below). Pass `--no-branch` to skip that and only fetch versions.

## Usage

```bash
node hrmVersion.js
node hrmVersion.js --prod
node hrmVersion.js --no-branch
node hrmVersion.js mf-hrm-portal hrm-permission hrm-actionguard hr-backend
node hrmVersion.js --prod audit-service fm-hrm
```

By default the script returns:

- `mf-hrm-portal`
- `hrm-permission`
- `hrm-actionguard`
- `hr-backend`
- `audit-service`
- `fm-hrm`
- `go-permission` (latest `packages/permission/go/v*` tag)
- `go-actionguard` (latest `actionguard/lib/v*` tag)

Portal package names may be provided with or without the `@feedmepos/` scope.
Go module versions come from git tags in `feedmepos/hrm-service` and are the
same for both environments — `--prod` makes no difference for them.

Unknown target names are rejected up front with the supported list, rather
than being looked up as a portal package and reported as a null version. Two
aliases are accepted: the retired name `go-permission-portal-enums` resolves
to `go-permission`, and `hrm-mcp` resolves to `fm-hrm`.

### Gitops-backed services

`hr-backend`, `audit-service` and `fm-hrm` are backend services built from
`feedmepos/hrm-service` and rolled out by ArgoCD. Their running version is
the `image.tag` in `feedmepos/gitops-apps`: from
`services/<service>/<dev|production>/MY/deploy.yaml` when it sets one,
otherwise `services/<service>/<dev|production>/deploy.yaml`, which the deploy workflow bumps with a commit
`<service>: <env>: <tag>`. All three go through the shared
`feedmepos/actions` deploy workflow, so one lookup path serves them all.

| Target          | hrm-service app      | ECR image       | Deploy workflow(s)                                   |
| --------------- | -------------------- | --------------- | ---------------------------------------------------- |
| `hr-backend`    | `apps/hrm-backend`   | `hr-backend`    | `hr-backend.yml` (before RFC-044: `deploy-hr-backend.yml`) |
| `audit-service` | `apps/audit-service` | `audit-service` | `audit-service.yml` (before: `deploy-audit-service.yml`) |
| `fm-hrm`        | `apps/hrm-mcp`       | `hrm-mcp`       | `fm-hrm.yml` (before: `deploy-hrm-mcp.yml`, `deploy-hrm-mcp-dev.yml`) |

`fm-hrm` is the HRM MCP server for Remy. Its app directory and ECR image are
both named `hrm-mcp`, but the k8s service and gitops manifest are `fm-hrm`,
so that is the target name here (`hrm-mcp` is accepted as an alias).

When a service has no manifest for the requested environment the result is
`version: null` with a `note` saying so instead of an error, so the rest of
the lookup still completes. A manifest that can't be read, or an env default
with no image tag, gives `version: null` with a `versionError` instead.

### Why two Go modules, not three

`hrm-service#155` (merged 2026-08-31) restructured the Go permission code:
`permission/lib`'s evaluator (`Ability`, `CheckAccess`, `PermissionAccessReq`,
`conditionbuilder`) moved into `packages/permission/go` as its `casl`
subpackage, and that module was released as `v0.1.0` — a deliberate breaking
clean break into `portal/` + `pos/` + `casl/` with no compatibility aliases.

`permission/lib` is now deprecated and frozen at `permission/lib/v0.0.2`; the
repo's own tagging instructions state it gets no new tags, so tracking it here
would report a version that can never change. The surviving module is no
longer "portal enums" only, so it takes over the plain `go-permission` name.

## Branch resolution

Versions carry no branch info themselves, but every publish/deploy is a
manually-dispatched GitHub Actions run in `feedmepos/hrm-service`, and the
run records the branch it was dispatched from. The script reconstructs it:

1. Find the version-bump commit in the manifest repo — the publish run
   commits `chore: update <pkg> to version <ver> in <env>` to
   `feedmepos/portal@ci`, or `<service>: <env>: <ver>` (e.g.
   `hr-backend: dev: 2.3.1-dev.2`, `fm-hrm: production: 0.1.0`) to
   `feedmepos/gitops-apps@main`.
2. That commit is made *by* the workflow run, so it falls inside the run's
   `[created_at, updated_at]` window — match it against successful runs of
   the target's publish workflow (`publish-hrm-portal-trusted.yml`,
   `publish-hrm-permission-trusted.yml`, `publish-hrm-actionguard-trusted.yml`,
   `hr-backend.yml`, `audit-service.yml` and `fm-hrm.yml`, with the pre-RFC-044
   `deploy-*.yml` files and other dormant legacy workflows as fallback).
   `deploy-hrm-mcp-reusable.yml` is `workflow_call` only — its runs are
   attributed to the caller — so it is not searched.
3. The matched run's `head_branch`/`head_sha` are the source branch and
   commit. Comparing `head_sha` with the branch's current tip yields
   `latest: true` when nothing has been pushed since; a missing branch
   (deleted after merge) yields `branchExists: false`.

Each result then includes `branch`, `commit` (short SHA), `latest`,
`branchExists`, `publishedAt`, `publishedBy`, and `runId`. If resolution
fails, `branch` is `null` with a `note` or `branchError` explaining why.

Git tags only exist for prod releases (dev publishes skip tagging), so run
correlation is the only reliable way to resolve dev branches.

For the Go modules the version *is* a git tag, but tags are pushed directly
(no dispatch run to correlate), so resolution walks a different chain: is the
tagged commit the tip of a branch (`latest: true`), is it contained in
`main`/`dev`, or failing that, which PR carried it (that PR's head branch).

## Requirements

- GitHub CLI (`gh`) must be installed and authenticated with access to:
  - `feedmepos/portal`
  - `feedmepos/gitops-apps`
  - `feedmepos/hrm-service` (branch resolution: commits, workflow runs, refs)

## Tests

Pure-logic tests (target resolution, manifest paths, tag parsing, missing
manifest handling) use Node's built-in runner and need no network:

```bash
node --test hrm/hrmVersion.test.js
```

The live GitHub lookups are exercised by running the CLI itself.

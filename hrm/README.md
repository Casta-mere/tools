# HRM (`hrm/`)

Fetch HRM-related versions from:

- `feedmepos/portal` package version manifests on branch `ci`
- `feedmepos/gitops-apps` HR backend manifests on branch `main`
- `feedmepos/hrm-service` git tags for the Go modules (`packages/permission/go/v*`, `actionguard/lib/v*`)

Each version is also resolved back to the git branch it was published from
(see below). Pass `--no-branch` to skip that and only fetch versions.

## Usage

```bash
node hrmVersion.js
node hrmVersion.js --prod
node hrmVersion.js --no-branch
node hrmVersion.js mf-hrm-portal hrm-permission hrm-actionguard hr-backend
```

By default the script returns:

- `mf-hrm-portal`
- `hrm-permission`
- `hrm-actionguard`
- `hr-backend`
- `go-permission` (latest `packages/permission/go/v*` tag)
- `go-actionguard` (latest `actionguard/lib/v*` tag)

Portal package names may be provided with or without the `@feedmepos/` scope.
Go module versions come from git tags in `feedmepos/hrm-service` and are the
same for both environments — `--prod` makes no difference for them.

Unknown target names are rejected up front with the supported list, rather
than being looked up as a portal package and reported as a null version. The
retired name `go-permission-portal-enums` still resolves to `go-permission`.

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
   `feedmepos/portal@ci`, or `hr-backend: <env>: <ver>` to
   `feedmepos/gitops-apps@main`.
2. That commit is made *by* the workflow run, so it falls inside the run's
   `[created_at, updated_at]` window — match it against successful runs of
   the target's publish workflow (`publish-hrm-portal-trusted.yml`,
   `publish-hrm-permission-trusted.yml`, `publish-hrm-actionguard-trusted.yml`,
   `deploy-hr-backend.yml`, with dormant legacy workflows as fallback).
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

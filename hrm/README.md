# HRM (`hrm/`)

Fetch HRM-related versions from:

- `feedmepos/portal` package version manifests on branch `ci`
- `feedmepos/gitops-apps` HR backend manifests on branch `main`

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

Portal package names may be provided with or without the `@feedmepos/` scope.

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

## Requirements

- GitHub CLI (`gh`) must be installed and authenticated with access to:
  - `feedmepos/portal`
  - `feedmepos/gitops-apps`
  - `feedmepos/hrm-service` (branch resolution: commits, workflow runs, refs)

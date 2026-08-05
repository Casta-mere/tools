---
allowed-tools: Bash(node:*)
description: Look up HRM frontend and backend versions from portal and gitops for both dev and prod, with the source branch each version was published from
---

## Your task

The user invoked `/hrm-version` with the following arguments: $ARGUMENTS

Use `{{REPO_ROOT}}/hrm/hrmVersion.js` to fetch HRM versions.

### Execute directory

Run commands from `{{REPO_ROOT}}/hrm`.

### Command

```bash
node {{REPO_ROOT}}/hrm/hrmVersion.js [--no-branch] [mf-hrm-portal hrm-permission hrm-actionguard hr-backend]
node {{REPO_ROOT}}/hrm/hrmVersion.js --prod [--no-branch] [mf-hrm-portal hrm-permission hrm-actionguard hr-backend]
```

### Behavior

1. If `$ARGUMENTS` is empty, run both commands with no extra target arguments to return the default HRM set for dev and prod.
2. If `$ARGUMENTS` includes one or more target names, pass the same target list to both commands.
3. Ignore `prod` and `--prod` in `$ARGUMENTS` because this command should always fetch both environments.
4. Branch resolution is on by default. Pass `--no-branch` only if the user asks to skip branch info (faster).
5. After running both commands, present the result as a single table with columns: target, dev version, dev branch, prod version, prod branch.
6. Format each branch cell from the JSON fields:
   - `branch` with `latest: true` → `<branch> (latest)`
   - `branch` with `branchExists: false` → `<branch> @ <commit> (deleted)`
   - `branch: null` → `?` (mention the `note`/`branchError` below the table if present)
   - otherwise (branch exists but has moved on) → `<branch> @ <commit>`
7. Do not show the source, commit, runId, publishedAt, or publishedBy columns unless the user explicitly asks for more detail.

### Notes

- Supported targets: `mf-hrm-portal`, `hrm-permission`, `hrm-actionguard`, `hr-backend`
- Portal package names may also be passed with the `@feedmepos/` scope.
- Data sources:
  - `feedmepos/portal` branch `ci`
  - `feedmepos/gitops-apps` branch `main`
- Branch resolution correlates the version-bump commit in the manifest repo with the publishing GitHub Actions run in `feedmepos/hrm-service`; the run's `head_branch`/`head_sha` identify the source branch and commit. `latest` means that commit is still the branch tip.

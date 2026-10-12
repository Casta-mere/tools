---
allowed-tools: Bash(bash:*), Bash(kubectl:*), AskUserQuestion
description: Force External Secrets Operator to re-pull a Kubernetes Secret from AWS Secrets Manager now (bumps the ExternalSecret force-sync annotation) — dev by default, prod with confirmation
---

## Your task

The user invoked `/secret-refresh` with the following arguments: $ARGUMENTS

Force External Secrets Operator (ESO) to re-read AWS Secrets Manager for an ExternalSecret using `{{REPO_ROOT}}/k8s/refresh-secret.sh`.

### Command

```bash
bash {{REPO_ROOT}}/k8s/refresh-secret.sh [--prod] [--region <cc> | --namespace <ns>] [--name <externalsecret>] [--check] [--timeout <s>]
```

Defaults: dev cluster, `--region my` (namespace `apps-my`), `--name hr-backend`.

### Behavior

1. Map `$ARGUMENTS` to flags: a country code (`my`, `sg`, `th`, `id`, …) → `--region`; an `apps-xx` value → `--namespace`; `prod` / `--prod` → `--prod`; any other bare word → `--name` (an ExternalSecret name, e.g. `hr-backend`). If the user names a region that does not exist, run `kubectl --context <ctx> get externalsecret -A | grep <name>` and show the available namespaces.
2. Run with `--check` first and show the user: last refresh time, Ready status, current key list.
3. **Dev:** run the real refresh straight away.
   **Prod:** before running without `--check`, print a summary (context, namespace, ExternalSecret, Secret) and this warning, then require explicit confirmation:
   ```
   ⚠️  PRODUCTION — this makes ESO overwrite Secret <ns>/<name> from AWS Secrets Manager now. Proceed?
   ```
   Only run after a clear "yes" / "confirm" / "go ahead".
4. Report the script output: new refresh time, keys added/removed, and the Deployments table. If a Deployment has no reloader annotation, tell the user the exact `kubectl rollout restart` command the script printed.
5. If the script exits with an ESO error (Ready=False), show the message. Usual causes: the key was removed in AWS, or the SecretStore IAM role lost access. Do not retry blindly.
6. If the script times out, suggest the ESO log command it printed and ask whether Twingate is connected.
7. "All regions" / "every country": list namespaces with `kubectl --context <ctx> get externalsecret -A | grep <name>`, then run the script once per namespace. For prod, one confirmation covering the whole list is enough, but show the list first.

### Notes

- Use this when a key was added or rotated in AWS Secrets Manager and the app needs it before the 24h `refreshInterval`. Typical symptom: ArgoCD app Synced but Degraded, new pod in `CreateContainerConfigError`, Secret missing the key.
- ArgoCD **Sync** does not trigger ESO because git did not change. Deleting the ExternalSecret node in ArgoCD also works (auto-sync recreates it, ESO fetches on creation) but is unnecessary with this script.
- The `force-sync` annotation is one-shot: only a change of its value triggers a fetch, the normal schedule continues, ArgoCD stays Synced (its diff ignores live-only fields).
- Running pods keep their old env until restarted; `reloader.stakater.com/auto: "true"` Deployments roll automatically. Pods stuck in `CreateContainerConfigError` recover on kubelet's next retry.
- Contexts: `twingate-dev-eks-api-server` / `twingate-prod-eks-api-server`. Twingate must be connected; a TLS or timeout error on the first kubectl call means it is not.

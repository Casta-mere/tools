# Kubernetes (`k8s/`)

Helpers around the FeedMe EKS clusters. All scripts talk to the cluster
through the Twingate-managed kubectl contexts, so Twingate must be connected:

| Flag        | Context                        |
| ----------- | ------------------------------ |
| (none)      | `twingate-dev-eks-api-server`  |
| `--prod`    | `twingate-prod-eks-api-server` |

Override with `K8S_CONTEXT_DEV` / `K8S_CONTEXT_PROD` or `--context <name>`.
Application namespaces are `apps-<country code>` (`apps-my`, `apps-sg`, …);
`--region <code>` picks one (default `my`), or pass `--namespace <ns>` directly.

## `refresh-secret.sh` — force an External Secrets Operator re-pull

```bash
./refresh-secret.sh                        # dev, apps-my, ExternalSecret hr-backend
./refresh-secret.sh --region sg            # dev, apps-sg
./refresh-secret.sh --prod --region my     # prod
./refresh-secret.sh --name <externalsecret>
./refresh-secret.sh --check                # read-only: show state, do not annotate
./refresh-secret.sh --timeout 120          # wait up to 120s (default 90)
```

### When you need it

A key was added or a value rotated in **AWS Secrets Manager** (for example
`dev-hr-backend`) and the app needs it now. Symptoms: ArgoCD shows the app
**Synced** but **Degraded**, the new pod sits in `CreateContainerConfigError`,
and the Kubernetes Secret is missing the key the Deployment env references.

Syncing in ArgoCD does not help: ArgoCD only makes the cluster match git, and
git did not change. External Secrets Operator (ESO) re-reads AWS only when the
ExternalSecret's `refreshInterval` elapses (24h for `hr-backend`).

### What it does

1. Prints the ExternalSecret's last `refreshTime`, Ready condition, current
   `force-sync` annotation and the target Secret's key list.
2. Sets the `force-sync` annotation to the current UTC timestamp
   (`kubectl annotate externalsecret <name> force-sync=<ts> --overwrite`).
3. Polls until `status.refreshTime` moves (or Ready turns False, or timeout).
4. Prints the new key list with keys added/removed, then lists the Deployments
   that consume the Secret and whether they carry
   `reloader.stakater.com/auto: "true"` (rolls out by itself) or need a manual
   `kubectl rollout restart`.

### Why the annotation works, and why it is one-shot

ESO reconciles an ExternalSecret when its generation or the hash of its
labels+annotations changes (`status.syncedResourceVersion` is
`<generation>-<hash>`). A new annotation value changes the hash, so the
operator fetches immediately. Afterwards the annotation is inert: only a
*change* of its value triggers anything, the `refreshInterval` schedule keeps
running as before, and ArgoCD keeps reporting Synced because its diff ignores
fields that exist only on the live object. Re-run the script with a fresh
timestamp whenever you need another immediate pull.

Alternative without kubectl: delete the ExternalSecret node in the ArgoCD UI;
auto-sync recreates it from git and ESO fetches on creation. Deleting the
Secret itself does not help, the ExternalSecret only reconciles on its own
schedule.

### Requirements

- `kubectl` with the Twingate contexts above, Twingate connected
- `jq` (ships with recent macOS; otherwise `brew install jq`)

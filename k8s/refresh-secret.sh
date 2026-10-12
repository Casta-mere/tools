#!/bin/bash
# Force External Secrets Operator (ESO) to re-pull an ExternalSecret from AWS
# Secrets Manager now, instead of waiting for its refreshInterval.
#
# Why: ArgoCD sync only makes the cluster match git. When the change was made
# in AWS Secrets Manager (new key, rotated value) nothing in git changed, so
# ESO keeps the old Secret until refreshInterval (24h for hr-backend) elapses.
# A pod whose env references the new key sits in CreateContainerConfigError
# until then.
#
# How: ESO reconciles an ExternalSecret whenever its generation or the hash of
# its labels+annotations changes (status.syncedResourceVersion is
# "<generation>-<hash>"). Bumping the `force-sync` annotation to a fresh
# timestamp changes the hash and triggers an immediate fetch. The annotation
# is inert afterwards — only a *change* of its value triggers anything — and
# the normal refreshInterval schedule carries on. ArgoCD keeps reporting
# Synced because its diff ignores live-only fields.
#
# Usage:
#   ./refresh-secret.sh                        # dev, apps-my, hr-backend
#   ./refresh-secret.sh --region sg            # dev, apps-sg
#   ./refresh-secret.sh --prod --region my     # prod cluster
#   ./refresh-secret.sh --name <externalsecret>
#   ./refresh-secret.sh --namespace <ns>       # explicit namespace instead of --region
#   ./refresh-secret.sh --check                # read-only: show state, do not annotate
#   ./refresh-secret.sh --timeout 120          # seconds to wait for the refresh (default 90)
#
# Requires: kubectl with the Twingate EKS contexts (Twingate connected), jq.
# Override contexts with K8S_CONTEXT_DEV / K8S_CONTEXT_PROD or --context.

set -euo pipefail

PROD=0
REGION="my"
NS=""
NAME="hr-backend"
CHECK=0
TIMEOUT=90
CONTEXT=""

usage() { sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --prod) PROD=1 ;;
    --region) REGION="${2:?--region needs a country code}"; shift ;;
    --namespace|-n) NS="${2:?--namespace needs a value}"; shift ;;
    --name) NAME="${2:?--name needs a value}"; shift ;;
    --context) CONTEXT="${2:?--context needs a value}"; shift ;;
    --timeout) TIMEOUT="${2:?--timeout needs seconds}"; shift ;;
    --check|--dry-run) CHECK=1 ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown argument: $1" >&2; usage 1 ;;
  esac
  shift
done

if [ -z "$CONTEXT" ]; then
  if [ "$PROD" = 1 ]; then
    CONTEXT="${K8S_CONTEXT_PROD:-twingate-prod-eks-api-server}"
  else
    CONTEXT="${K8S_CONTEXT_DEV:-twingate-dev-eks-api-server}"
  fi
fi
[ -n "$NS" ] || NS="apps-$(printf '%s' "$REGION" | tr '[:upper:]' '[:lower:]')"

command -v kubectl >/dev/null || { echo "kubectl not found" >&2; exit 1; }
command -v jq >/dev/null || { echo "jq not found (brew install jq)" >&2; exit 1; }

k() { kubectl --context "$CONTEXT" -n "$NS" --request-timeout=15s "$@"; }
es_field() { k get externalsecret "$NAME" -o jsonpath="$1"; }
secret_keys() {
  # Keys of the target Secret, one per line, sorted (Go template ranges maps in key order).
  k get secret "$SECRET" -o go-template='{{range $k,$v := .data}}{{$k}}{{"\n"}}{{end}}' 2>/dev/null \
    | grep -v '^$' || true
}
print_keys() { if [ -n "$1" ]; then printf '%s\n' "$1" | sed 's/^/    /'; else echo "    (none)"; fi; }

if ! k get externalsecret "$NAME" >/dev/null 2>&1; then
  echo "ExternalSecret $NS/$NAME not found on context $CONTEXT" >&2
  echo "Hint: if this fails with a TLS/timeout error, connect Twingate first." >&2
  exit 1
fi

SECRET="$(es_field '{.spec.target.name}')"
[ -n "$SECRET" ] || SECRET="$NAME"

env_label="dev"; [ "$PROD" = 1 ] && env_label="PROD"
before_refresh="$(es_field '{.status.refreshTime}')"
ready="$(es_field '{.status.conditions[?(@.type=="Ready")].status}')"
ready_msg="$(es_field '{.status.conditions[?(@.type=="Ready")].message}')"
interval="$(es_field '{.spec.refreshInterval}')"
last_force="$(es_field '{.metadata.annotations.force-sync}')"
before_keys="$(secret_keys)"

echo "Environment:     $env_label ($CONTEXT)"
echo "ExternalSecret:  $NS/$NAME  ->  Secret: $NS/$SECRET"
echo "refreshInterval: ${interval:-?}"
echo "Last refresh:    ${before_refresh:-never}"
echo "Ready:           ${ready:-?}${ready_msg:+ ($ready_msg)}"
echo "force-sync:      ${last_force:-<unset>}"
echo "Secret keys (current):"
print_keys "$before_keys"

if [ "$CHECK" = 1 ]; then
  echo
  echo "--check: no changes made."
  exit 0
fi

stamp="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo
echo "Annotating force-sync=$stamp ..."
k annotate externalsecret "$NAME" "force-sync=$stamp" --overwrite >/dev/null

start=$SECONDS
while :; do
  now_refresh="$(es_field '{.status.refreshTime}')"
  ready="$(es_field '{.status.conditions[?(@.type=="Ready")].status}')"
  ready_msg="$(es_field '{.status.conditions[?(@.type=="Ready")].message}')"
  if [ -n "$now_refresh" ] && [ "$now_refresh" != "$before_refresh" ]; then
    break
  fi
  if [ "$ready" = "False" ]; then
    echo "ESO reported an error: ${ready_msg:-<no message>}" >&2
    echo "Check the SecretStore IAM access and that the AWS secret key still exists." >&2
    exit 1
  fi
  if [ $((SECONDS - start)) -ge "$TIMEOUT" ]; then
    echo "Timed out after ${TIMEOUT}s: refreshTime still $before_refresh" >&2
    echo "Check ESO logs: kubectl --context $CONTEXT -n external-secrets logs deploy/external-secrets --tail=50" >&2
    exit 1
  fi
  sleep 2
done

after_keys="$(secret_keys)"
added="$(comm -13 <(printf '%s\n' "$before_keys") <(printf '%s\n' "$after_keys") | grep -v '^$' || true)"
removed="$(comm -23 <(printf '%s\n' "$before_keys") <(printf '%s\n' "$after_keys") | grep -v '^$' || true)"

echo "Refreshed:       $now_refresh (after $((SECONDS - start))s, Ready=$ready)"
echo "Secret keys (now):"
print_keys "$after_keys"
if [ -n "$added" ]; then echo "Added:";   print_keys "$added";   fi
if [ -n "$removed" ]; then echo "Removed:"; print_keys "$removed"; fi
[ -z "$added$removed" ] && echo "Key set unchanged (values may still have been updated)."

# Which Deployments consume this Secret, and will they pick the change up on their own?
workloads="$(k get deploy -o json | jq -r --arg s "$SECRET" '
  .items[]
  | select(
      ([ .spec.template.spec.containers[].env[]?.valueFrom.secretKeyRef.name?,
         .spec.template.spec.containers[].envFrom[]?.secretRef.name?,
         .spec.template.spec.volumes[]?.secret.secretName? ] | index($s)) != null)
  | "\(.metadata.name)\t\(.spec.template.metadata.annotations["reloader.stakater.com/auto"] // "-")"')"
echo
if [ -n "$workloads" ]; then
  echo "Deployments using Secret $SECRET:"
  while IFS=$'\t' read -r dep auto; do
    if [ "$auto" = "true" ]; then
      echo "    $dep  (reloader auto=true: rolls out automatically)"
    else
      echo "    $dep  (no reloader: kubectl --context $CONTEXT -n $NS rollout restart deploy/$dep)"
    fi
  done <<< "$workloads"
else
  echo "No Deployment in $NS references Secret $SECRET."
fi
echo "Pods stuck in CreateContainerConfigError start on kubelet's next retry; running pods keep old env until restarted."

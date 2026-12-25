#!/usr/bin/env bash
# Installs the Helm chart on the current Kubernetes cluster (CI uses kind), checks it with
# helm test, then signs up, runs a plain-English browser test through the in-cluster
# runner against scripts/demo-shop.mjs, and checks the results.
#
#   TAG=ci scripts/helm-e2e.sh        # images ghcr.io/hiroksarker/trace-*:$TAG must be on the nodes
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=${TAG:-ci}
NS=${NS:-trace-e2e}
REL=trace
CHART=deploy/helm/trace
H() { helm "$@" -n "$NS"; }
K() { kubectl -n "$NS" "$@"; }
ok=0
expect() { if [ "$2" = "$3" ]; then ok=$((ok+1)); echo "ok   $1"; else echo "FAIL $1: got [$2], want [$3]"; exit 1; fi; }

kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
SET=(--set image.tag="$TAG" --set publicUrl=http://localhost:18080 --set allowSignup=true)

echo "== install"
H install $REL $CHART "${SET[@]}" --wait --timeout 10m
H test $REL --timeout 5m
expect "every pod is ready" "$(K get pods -l app.kubernetes.io/instance=$REL -o json | jq '[.items[] | select(.status.phase=="Running") | .status.containerStatuses[].ready] | all')" true

echo "== a shop to test against"
K create configmap demo-shop --from-file=demo-shop.mjs=scripts/demo-shop.mjs --dry-run=client -o yaml | K apply -f - >/dev/null
K apply -f - >/dev/null <<YAML
apiVersion: v1
kind: Pod
metadata: { name: shop, labels: { app: shop } }
spec:
  containers:
    - name: shop
      image: node:22-alpine
      command: [node, /app/demo-shop.mjs]
      env: [{ name: PORT, value: "4050" }]
      volumeMounts: [{ name: app, mountPath: /app }]
      readinessProbe: { httpGet: { path: /login, port: 4050 } }
  volumes: [{ name: app, configMap: { name: demo-shop } }]
---
apiVersion: v1
kind: Service
metadata: { name: shop }
spec: { selector: { app: shop }, ports: [{ port: 4050 }] }
YAML
K wait --for=condition=Ready pod/shop --timeout=5m >/dev/null

K port-forward svc/$REL-web 18080:80 >/tmp/pf.log 2>&1 &
PF=$!
trap 'kill $PF 2>/dev/null || true' EXIT
for i in $(seq 30); do curl -fs localhost:18080/healthz >/dev/null && break; sleep 1; done
API=http://localhost:18080
call() { curl -fsS -X "$1" "$API$2" -H 'content-type: application/json' ${TOKEN:+-H "authorization: Bearer $TOKEN"} ${WS:+-H "x-trace-workspace: $WS"} ${3:+-d "$3"}; }

echo "== sign up through the web service"
R=$(call POST /v1/auth/signup '{"email":"admin@example.com","name":"Admin","password":"a long password 123","workspaceName":"Helm"}')
TOKEN=$(echo "$R" | jq -r .token); WS=$(echo "$R" | jq -r .workspace.id)
expect "sign-up works through the chart's web proxy" "$(echo "$R" | jq -r '.workspace.id != null')" true
AGENT=$(call POST /v1/tokens "{\"name\":\"runner\",\"kind\":\"agent\",\"workspaceId\":\"$WS\"}" | jq -r .token)

echo "== secrets survive an upgrade"
before=$(K get secret $REL-secrets -o jsonpath='{.data.postgres-password}')
H upgrade $REL $CHART "${SET[@]}" --set runner.enabled=true --set runner.workspace="$WS" --set runner.token="$AGENT" --wait --timeout 10m
expect "generated passwords are kept on upgrade" "$(K get secret $REL-secrets -o jsonpath='{.data.postgres-password}')" "$before"
expect "data is still there after the upgrade" "$(call GET /v1/projects | jq -r 'type')" array

echo "== a browser run through the in-cluster runner"
call POST /v1/projects '{"key":"HE","name":"Helm e2e"}' >/dev/null
C() { call POST /v1/projects/HE/cases "{\"title\":\"$1\",\"tags\":[\"ui\"],\"steps\":$2}" | jq -r .ref; }
C "Sign in" '[{"action":"Go to \"/login\""},{"action":"Type \"ann@example.com\" into \"Email\", then type \"pizza123\" into \"Password\""},{"action":"Click \"Sign in\"","expected":"See \"Welcome back, Ann\""}]' >/dev/null
C "Coupon" '[{"action":"Go to \"/cart\""},{"action":"Type \"SAVE10\" into \"Coupon\" and then click \"Apply\"","expected":"See \"Coupon applied\""}]' >/dev/null
RUN=$(call POST /v1/projects/HE/browser-runs '{"baseUrl":"http://shop:4050","tag":"ui"}' | jq -r .run)
for i in $(seq 90); do [ "$(call GET /v1/runs/$RUN | jq -r '.completed_at != null')" = true ] && break; sleep 2; done
D=$(call GET /v1/runs/$RUN)
expect "the runner pod passes and fails cases as written" "$(echo "$D" | jq -r '[.summary.passed, .summary.failed] | join(" ")')" "1 1"
expect "each step has a screenshot" "$(echo "$D" | jq -r '[.results[].evidence[] | .shot != null] | all')" true

echo "== uninstall keeps the generated secret"
H uninstall $REL --wait >/dev/null
expect "the secret is kept for a later install" "$(K get secret $REL-secrets -o name)" "secret/$REL-secrets"
echo "helm e2e: $ok checks passed"

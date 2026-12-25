# Installing Trace with no internet

This bundle holds every Trace image (API, web, MQTT broker, CI ingest, notifier, browser
runner and Postgres 17), the Helm chart and a values file. Nothing is downloaded during the
install or when Trace runs; AI stays off unless a team adds a key for a model it can reach.

On a machine inside the network, with `helm` and either `docker` or access to a node:

```sh
tar -xzf trace-airgap-VERSION.tar.gz && cd trace-airgap-VERSION
./load.sh registry.internal:5000     # or ./load.sh --k3s on a single-node k3s
# edit values-airgap.yaml: publicUrl, ingress, and externalDatabase if you have your own Postgres
helm install trace ./trace-VERSION.tgz -n trace --create-namespace -f values-airgap.yaml
helm test trace -n trace
```

`load.sh` checks the bundle against `SHA256SUMS` first. Upgrades work the same way with a newer
bundle and `helm upgrade`; the API applies database migrations on start.

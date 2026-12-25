#!/usr/bin/env bash
# Loads the Trace images from this bundle where there is no internet.
#
#   ./load.sh registry.internal:5000     # push every image to your registry (needs docker)
#   ./load.sh --k3s                      # import straight into a single-node k3s (needs sudo)
#   ./load.sh --containerd               # the same for any containerd node (ctr, namespace k8s.io)
#
# Then install the chart:
#   helm install trace ./trace-*.tgz -n trace --create-namespace -f values-airgap.yaml
set -euo pipefail
cd "$(dirname "$0")"

sha256sum -c --quiet SHA256SUMS
echo "Bundle checks out."

case "${1:-}" in
  "")
    echo "usage: ./load.sh REGISTRY | --k3s | --containerd" >&2; exit 2 ;;
  --k3s)
    sudo k3s ctr -n k8s.io images import images.tar
    sed -i 's#^  imageRegistry: .*#  imageRegistry: ""#' values-airgap.yaml
    echo "Imported. values-airgap.yaml keeps the images' own names." ;;
  --containerd)
    sudo ctr -n k8s.io images import images.tar
    sed -i 's#^  imageRegistry: .*#  imageRegistry: ""#' values-airgap.yaml
    echo "Imported on this node. Run it on every node, or push to a registry instead." ;;
  *)
    REG=${1%/}
    docker load -i images.tar
    while read -r src path; do
      docker tag "$src" "$REG/$path"
      docker push "$REG/$path"
    done < images.txt
    sed -i "s#^  imageRegistry: .*#  imageRegistry: \"$REG\"#" values-airgap.yaml
    echo "Pushed to $REG. values-airgap.yaml now points there." ;;
esac

echo
echo "Next: helm install trace ./$(ls trace-*.tgz) -n trace --create-namespace -f values-airgap.yaml"

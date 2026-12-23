#!/bin/bash
# Installs or updates Caphene's monitoring on a Linux x86-64 machine at home.
# usage: ops/deploy-monitoring.sh [ssh host, default ksx]
#
# Needs no root there. The machine and Caphene's server must both be on our
# Tailscale network, the server under the name "caphene".
set -euo pipefail
cd "$(dirname "$0")/monitoring"
COPYFILE_DISABLE=1 tar -czf - . | ssh -o BatchMode=yes "${1:-ksx}" '
  set -eu
  dir=$HOME/.local/share/caphene-monitoring
  mkdir -p "$dir" && chmod 700 "$dir" && cd "$dir"
  tar -xzf - && exec bash ./install.sh'

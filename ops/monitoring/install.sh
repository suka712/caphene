#!/bin/bash
# Run by ../deploy-monitoring.sh, in ~/.local/share/caphene-monitoring.
set -euo pipefail
umask 077

# The Grafana it adds a dashboard to; Retsu's scripts/deploy-monitoring.sh runs it.
GRAFANA=$HOME/.local/share/retsu-monitoring

# Made once by hand; see "Emails" in ../README.md.
for file in sns-topic sns-credentials; do
  [ -s "$file" ] || { echo "Missing $PWD/$file" >&2; exit 1; }
done
chmod 600 sns-credentials

server=$(tailscale ip -4 "${SERVER_NAME:-caphene}")
monitor=$(tailscale ip -4)
sed -i "s/SERVER_ADDRESS/$server/" prometheus.yml
sed -i "s/MONITOR_ADDRESS/$monitor/" tempo.yaml
sed -i "s/TOPIC_ARN/$(cat sns-topic)/" alertmanager.yml
sed -i "s|HOME_DIR|$HOME|" grafana/dashboards.yaml

fetch() { # NAME VERSION URL SHA256 PATH_IN_ARCHIVE
  [ "$(cat "$1/.version" 2>/dev/null)" = "$2" ] && return
  curl -fsSL -o "$1.tar.gz" "$3"
  echo "$4  $1.tar.gz" | sha256sum -c -
  rm -rf "$1.new" && mkdir "$1.new"
  tar -xzf "$1.tar.gz" -C "$1.new"
  echo "$2" >"$1.new/$5.version"
  rm -rf "$1" "$1.tar.gz" && mv "$1.new/$5" "$1"
  rm -rf "$1.new"
}
fetch prometheus 3.17.0 \
  https://github.com/prometheus/prometheus/releases/download/v3.17.0/prometheus-3.17.0.linux-amd64.tar.gz \
  9a73a05033c76ccec9dba2285eabdd897d347186908fa79417356f915fdb9427 prometheus-3.17.0.linux-amd64/
fetch alertmanager 0.35.1 \
  https://github.com/prometheus/alertmanager/releases/download/v0.35.1/alertmanager-0.35.1.linux-amd64.tar.gz \
  626bb9ae4486e14044705a6d6a0394f2ad8e3bf40df918f18f15b3d3775aa069 alertmanager-0.35.1.linux-amd64/
fetch tempo 3.1.2 \
  https://github.com/grafana/tempo/releases/download/v3.1.2/tempo_3.1.2_linux_amd64.tar.gz \
  93a1ee385673eb9b9bfc1a02c7ca63493364b68f17418fb428a701f43b504b2b ""

prometheus/promtool check config prometheus.yml
prometheus/promtool test rules alerts_test.yml
alertmanager/amtool check-config alertmanager.yml

mkdir -p ~/.config/systemd/user
cp caphene-prometheus.service caphene-alertmanager.service caphene-tempo.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable -q caphene-prometheus caphene-alertmanager caphene-tempo
systemctl --user restart caphene-prometheus caphene-alertmanager caphene-tempo

wait_for() { # NAME URL
  for _ in $(seq 60); do curl -sf -o /dev/null -m 2 "$2" && return; sleep 1; done
  echo "$1 did not start; see journalctl --user -u caphene-$1" >&2
  exit 1
}
wait_for prometheus http://127.0.0.1:9091/-/ready
wait_for alertmanager http://127.0.0.1:9095/-/ready
wait_for tempo http://127.0.0.1:3200/ready

# Grafana reads these again without a restart.
cp grafana/datasources.yaml "$GRAFANA/provisioning/datasources/caphene.yaml"
cp grafana/dashboards.yaml "$GRAFANA/provisioning/dashboards/caphene.yaml"
address=$(awk -F' = ' '$1 == "http_addr" {a=$2} $1 == "http_port" {p=$2} END {print a ":" p}' "$GRAFANA/grafana.ini")
for what in datasources dashboards; do
  printf 'user = "admin:%s"' "$(cat "$GRAFANA/grafana-password")" |
    curl -sf -m 30 -K - -X POST "http://$address/api/admin/provisioning/$what/reload"
  echo
done
echo "Dashboard: http://$address/d/caphene"

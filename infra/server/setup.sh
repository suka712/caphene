#!/bin/bash
# Turns a new Ubuntu 24.04 machine into Caphene's server, and is safe to run again.
# Run as root, from a clone of this repo in /opt/caphne. A new EC2 instance does
# that by itself on its first boot: see user_data in ../modules/backend/main.tf.
#
# Everything it downloads is reachable over IPv6, the only internet the server has.
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive COREPACK_ENABLE_DOWNLOAD_PROMPT=0

# 512 MB of memory is too little to install and build in.
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
  swapon /swapfile
fi

# Logs may not fill the disk.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=100M\n' >/etc/systemd/journald.conf.d/size.conf
systemctl restart systemd-journald

# Lets AWS Systems Manager, and with it the deploy job, reach the server.
agent=snap.amazon-ssm-agent.amazon-ssm-agent.service
if systemctl cat "$agent" >/dev/null 2>&1; then
  mkdir -p "/etc/systemd/system/$agent.d"
  printf '[Service]\nEnvironment="AWS_USE_DUALSTACK_ENDPOINT=true"\nEnvironment="AWS_USE_FIPS_ENDPOINT=false"\n' \
    >"/etc/systemd/system/$agent.d/dualstack.conf"
  systemctl daemon-reload
  systemctl restart "$agent"
fi

apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg unzip sudo
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key |
  gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
cat >/etc/apt/sources.list.d/nodesource.sources <<SOURCES
Types: deb
URIs: https://deb.nodesource.com/node_24.x
Suites: nodistro
Components: main
Architectures: $(dpkg --print-architecture)
Signed-By: /usr/share/keyrings/nodesource.gpg
SOURCES
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg \
  -o /usr/share/keyrings/tailscale-archive-keyring.gpg
echo 'deb [signed-by=/usr/share/keyrings/tailscale-archive-keyring.gpg] https://pkgs.tailscale.com/stable/ubuntu noble main' \
  >/etc/apt/sources.list.d/tailscale.list
apt-get update -qq
apt-get install -y -qq nodejs redis-server tailscale # Redis answers only on this machine
systemctl enable --now redis-server tailscaled
corepack enable pnpm

if ! command -v aws >/dev/null; then
  curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-$(uname -m).zip" -o /tmp/awscli.zip
  unzip -q /tmp/awscli.zip -d /tmp
  /tmp/aws/install
  rm -r /tmp/awscli.zip /tmp/aws
fi

chown -R ubuntu:ubuntu /opt/caphne
cd /opt/caphne
sudo -u ubuntu --preserve-env=COREPACK_ENABLE_DOWNLOAD_PROMPT pnpm install --frozen-lockfile
sudo -u ubuntu --preserve-env=COREPACK_ENABLE_DOWNLOAD_PROMPT pnpm --filter server build:deploy

install -m 755 infra/server/caphne-load-env.sh /usr/local/bin/caphne-load-env.sh
install -m 644 infra/server/caphne.service /etc/systemd/system/caphne.service
systemctl daemon-reload
systemctl enable caphne
systemctl restart caphne

for _ in $(seq 30); do
  if curl -sf http://localhost:8080/health/ready; then
    echo
    tailscale status >/dev/null 2>&1 ||
      echo "Left to do: join the private network, see infra/server/README.md"
    exit 0
  fi
  sleep 2
done
journalctl -u caphne -n 50 --no-pager
exit 1

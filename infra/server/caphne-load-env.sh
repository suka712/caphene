#!/bin/bash
# Writes the app's settings from AWS Parameter Store to /etc/caphne.env.
# caphne.service runs it as root before each start.
set -euo pipefail
REGION=ap-southeast-1
PREFIX=/caphne/prod
OUT=/etc/caphne.env
aws ssm get-parameters-by-path --region "$REGION" --path "$PREFIX" --with-decryption --recursive --query 'Parameters[*].[Name,Value]' --output text | awk -F'\t' '{n=split($1,a,"/"); key=a[n]; val=$2; gsub(/"/, "\\\"", val); printf "%s=\"%s\"\n", key, val}' > "$OUT.tmp"
chmod 600 "$OUT.tmp"
mv "$OUT.tmp" "$OUT"

#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f ".cert/fullchain.pem" ] || [ ! -f ".cert/server-key.pem" ]; then
  bash scripts/generate-cert.sh
fi

export HTTPS=1
exec node --env-file-if-exists=.env server/index.js

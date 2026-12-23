#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT/hub"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Edite $ROOT/hub/.env (secrets Discord, HUB_IDENTITY_SECRET)"
  echo "Puis relance: bash $ROOT/install.sh"
  exit 1
fi

mkdir -p "$ROOT/hub/data"
chmod 700 "$ROOT/private" "$ROOT/hub/data"
chmod 600 "$ROOT/private/templates/"* "$ROOT/private/payloads/"* || true
chmod 600 "$ROOT/hub/.env"

if ! command -v node >/dev/null; then
  echo "Installe Node.js 20+ d'abord (https://nodejs.org)"
  exit 1
fi

npm ci --omit=dev
echo
echo "OK. Demarre avec systemd:"
echo "  sudo cp $ROOT/educational-socket.service /etc/systemd/system/"
echo "  sudo systemctl daemon-reload"
echo "  sudo systemctl enable --now educational-socket"
echo
echo "Ou a la main:"
echo "  cd $ROOT/hub && NODE_ENV=production node dist/index.js"

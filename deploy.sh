#!/usr/bin/env bash
# Déploiement complet vers educational@203.0.113.10:/var/www/educational
# Lance depuis Git Bash uniquement (pas cmd.exe ni PowerShell)
# Usage: bash deploy.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
KEY="$ROOT/.deploy_key"
REMOTE="educational@203.0.113.10"
REMOTE_DIR="/var/www/educational"

# Clé SSH (chemin Git Bash)
SCRATCHPAD_KEY="C:/path/to/user/AppData/Local/Temp/claude/project/4017473c-1eff-4b6f-827b-f19c5421a62e/scratchpad/deploy_key"

if [ ! -f "$KEY" ]; then
  if [ -f "$SCRATCHPAD_KEY" ]; then
    cp "$SCRATCHPAD_KEY" "$KEY"
    chmod 600 "$KEY"
  else
    echo "ERREUR: clé SSH introuvable."
    echo "Crée le fichier $KEY avec la clé privée educational"
    exit 1
  fi
fi

echo "=== 1/4 Build ==="
cd "$ROOT"
node scripts/pack-prod.mjs

echo ""
echo "=== 2/4 Transfert ==="
tar -czf - \
  --exclude='hub/.env' \
  --exclude='hub/data' \
  -C "$ROOT" \
  production \
| ssh -i "$KEY" \
  -o StrictHostKeyChecking=accept-new \
  "$REMOTE" \
  "tar -xzf - --strip-components=1 -C $REMOTE_DIR"

echo ""
echo "=== 3/4 npm ci sur le serveur ==="
ssh -i "$KEY" "$REMOTE" "cd $REMOTE_DIR/hub && npm ci --omit=dev 2>&1 | tail -5"

echo ""
echo "=== 4/4 Instructions finales (à faire en root) ==="
cat <<'EOF'

  SSH en root sur le serveur puis :

    sudo cp /var/www/educational/educational-socket.service /etc/systemd/system/educational-socket.service
    sudo chown -R educational:educational /var/www/educational
    sudo systemctl daemon-reload
    sudo systemctl enable educational-socket
    sudo systemctl restart educational-socket
    sudo systemctl status educational-socket

  Si nginx pas encore configuré :
    sudo cp /var/www/educational/nginx.conf /etc/nginx/sites-available/educational-socket
    sudo ln -sf /etc/nginx/sites-available/educational-socket /etc/nginx/sites-enabled/
    sudo nginx -t && sudo systemctl reload nginx

EOF

echo "=== Déploiement terminé ==="

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const out = path.join(root, 'production')

const PROD_DOMAIN = process.env.EDUCATIONAL_DOMAIN || 'example.invalid'
const PROD_URL = `https://${PROD_DOMAIN}`
const INSTALL_DIR = '/var/www/educational'

function rmrf(target) {
	fs.rmSync(target, { recursive: true, force: true })
}

function mkdirp(target) {
	fs.mkdirSync(target, { recursive: true })
}

function copyFile(from, to) {
	mkdirp(path.dirname(to))
	fs.copyFileSync(from, to)
}

function copyDirContents(from, to) {
	mkdirp(to)
	for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
		const src = path.join(from, entry.name)
		const dest = path.join(to, entry.name)
		if (entry.isDirectory()) copyDirContents(src, dest)
		else copyFile(src, dest)
	}
}

function run(cmd, cwd) {
	console.log(`> ${cmd}`)
	execSync(cmd, { cwd, stdio: 'inherit', shell: true })
}

console.log(`Domaine prod: ${PROD_DOMAIN}`)
console.log('Building fivem-extension (payload)…')
run('npm run build', path.join(root, 'fivem-extension'))

console.log('Building panel…')
run('npm run build', path.join(root, 'panel'))

console.log('Building hub…')
run('npm run build', path.join(root, 'hub'))

rmrf(out)
mkdirp(out)

copyDirContents(path.join(root, 'hub', 'dist'), path.join(out, 'hub', 'dist'))
copyFile(
	path.join(root, 'hub', 'package.json'),
	path.join(out, 'hub', 'package.json')
)
copyFile(
	path.join(root, 'hub', 'package-lock.json'),
	path.join(out, 'hub', 'package-lock.json')
)

for (const name of [
	'client.template.js',
	'payload.base.js',
	'client-bus.js',
]) {
	copyFile(
		path.join(root, 'templates', name),
		path.join(out, 'private', 'templates', name)
	)
}

for (const name of [
	'payload_server_lua.lua',
	'payload_client_lua.lua',
	'payload_client_js.js',
]) {
	copyFile(
		path.join(root, 'payloads', name),
		path.join(out, 'private', 'payloads', name)
	)
}

copyDirContents(path.join(root, 'panel', 'dist'), path.join(out, 'public'))
mkdirp(path.join(out, 'hub', 'data'))

const envExample = `NODE_ENV=production
PORT=3099
PUBLIC_HUB_URL=${PROD_URL}
PANEL_ORIGIN=${PROD_URL}
HUB_IDENTITY_SECRET=COLLE-ICI-UN-SECRET-LONG-RANDOM
COOKIE_SECURE=1
ALLOW_PASSWORD_LOGIN=0

TEMPLATES_DIR=../private/templates
PAYLOADS_DIR=../private/payloads
PANEL_DIST=../public

DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_REQUIRED_ROLE_ID=
DISCORD_REDIRECT_URI=${PROD_URL}/api/auth/discord/callback
`

fs.writeFileSync(path.join(out, 'hub', '.env.example'), envExample, 'utf8')

const installSh = `#!/bin/bash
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
`

fs.writeFileSync(
	path.join(out, 'install.sh'),
	installSh.replace(/\r\n/g, '\n'),
	'utf8'
)

const service = `[Unit]
Description=Bande Z (BD FIVEM) panel + hub
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}/hub
Environment=NODE_ENV=production
EnvironmentFile=${INSTALL_DIR}/hub/.env
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=3
User=educational
Group=educational
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
`

fs.writeFileSync(path.join(out, 'educational-socket.service'), service, 'utf8')

const nginx = `# Copie vers /etc/nginx/sites-available/educational-socket
# Domaine: ${PROD_DOMAIN}

server {
    listen 80;
    server_name ${PROD_DOMAIN};
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ${PROD_DOMAIN};

    ssl_certificate     /etc/letsencrypt/live/${PROD_DOMAIN}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${PROD_DOMAIN}/privkey.pem;

    server_tokens off;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    add_header Referrer-Policy no-referrer always;

    location ^~ /templates { return 404; }
    location ^~ /payloads { return 404; }
    location ^~ /private { return 404; }
    location ^~ /.env { return 404; }
    location ^~ /.git { return 404; }

    location / {
        proxy_pass http://127.0.0.1:3099;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        client_max_body_size 120m;
    }
}
`

fs.writeFileSync(path.join(out, 'nginx.conf'), nginx, 'utf8')

const readme = `# Bande Z (BD FIVEM) — installation production

Panel + hub pour **${PROD_DOMAIN}**.

Ce dossier contient uniquement ce qu'il faut en prod (pas de sources, pas de Vite,
pas de fivem-extension). Généré par \`node scripts/pack-prod.mjs\`.

---

## Un seul domaine suffit (pas un sous-domaine hub séparé)

**Tu n'as pas besoin d'un autre sous-domaine pour le hub.**

En production, **un seul processus Node** (le hub) sert tout sur le port local
**3099** :

| Chemin | Usage |
|--------|--------|
| \`https://${PROD_DOMAIN}/\` | Interface web (panel) |
| \`https://${PROD_DOMAIN}/api/*\` | API REST + login Discord |
| \`https://${PROD_DOMAIN}/socket.io\` | WebSocket panel + serveurs FiveM |

Nginx fait le HTTPS public et reverse-proxy vers \`127.0.0.1:3099\`.
Le port **3099 ne doit pas être exposé** sur Internet.

Dans \`hub/.env\`, mets le **même URL** pour :

- \`PUBLIC_HUB_URL=${PROD_URL}\` — URL embarquée dans les payloads FiveM
- \`PANEL_ORIGIN=${PROD_URL}\` — origine autorisée (cookies, CORS)

Un second sous-domaine (ex. \`hub.example.invalid.fr\`) n'est **pas nécessaire**.
Tu peux en ajouter un plus tard pour isoler le trafic FiveM, mais ça complique
Discord OAuth, les cookies et la config — **garde tout sur
\`${PROD_DOMAIN}\`**.

---

## Prérequis VPS (Ubuntu 22/24)

- Node.js **20+** (\`node -v\`)
- nginx
- certbot (\`python3-certbot-nginx\`)
- Nom DNS **A** : \`${PROD_DOMAIN}\` → IP du VPS
- Ports ouverts : **22**, **80**, **443**

---

## Installation rapide

### 1. Copier le pack sur le serveur

Sur le VPS :

\`\`\`bash
sudo mkdir -p ${INSTALL_DIR}
sudo rsync -a --delete ./ ${INSTALL_DIR}/
# ou: sudo cp -a production/. ${INSTALL_DIR}/
sudo chown -R www-data:www-data ${INSTALL_DIR}
\`\`\`

### 2. Configurer l'environnement

\`\`\`bash
cd ${INSTALL_DIR}
sudo -u www-data bash install.sh
# crée hub/.env depuis .env.example — édite puis relance
sudo nano ${INSTALL_DIR}/hub/.env
\`\`\`

**Variables obligatoires :**

\`\`\`env
NODE_ENV=production
PORT=3099
PUBLIC_HUB_URL=${PROD_URL}
PANEL_ORIGIN=${PROD_URL}
HUB_IDENTITY_SECRET=<génère avec: openssl rand -hex 32>
COOKIE_SECURE=1
ALLOW_PASSWORD_LOGIN=0
\`\`\`

**Discord (login obligatoire en prod) :**

\`\`\`env
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_REQUIRED_ROLE_ID=
DISCORD_REDIRECT_URI=${PROD_URL}/api/auth/discord/callback
\`\`\`

### 3. Installer les dépendances Node

\`\`\`bash
cd ${INSTALL_DIR}
sudo -u www-data bash install.sh
\`\`\`

### 4. nginx + HTTPS

\`\`\`bash
sudo cp ${INSTALL_DIR}/nginx.conf /etc/nginx/sites-available/educational-socket
sudo ln -sf /etc/nginx/sites-available/educational-socket /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d ${PROD_DOMAIN}
\`\`\`

Si certbot échoue avant le premier certificat, commente temporairement les lignes
\`ssl_certificate\` dans nginx, utilise seulement \`listen 80\`, puis relance
certbot.

### 5. systemd

\`\`\`bash
sudo cp ${INSTALL_DIR}/educational-socket.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now educational-socket
sudo systemctl status educational-socket
\`\`\`

### 6. Vérifications

\`\`\`bash
curl -sS https://${PROD_DOMAIN}/health
# {"ok":true}

curl -sS -o /dev/null -w "%{http_code}" https://${PROD_DOMAIN}/templates/
# 404
\`\`\`

Ouvre **${PROD_URL}** → login Discord → télécharge le payload → installe sur
FXServer.

---

## Discord Developer Portal

1. [Discord Developer Portal](https://discord.com/developers/applications) → ton app
2. **OAuth2 → Redirects** : ajoute exactement  
   \`${PROD_URL}/api/auth/discord/callback\`
3. **OAuth2 → URL Generator** : scopes \`identify\` + \`guilds.members.read\`
4. Copie **Client ID** et **Client Secret** dans \`.env\`
5. \`DISCORD_BOT_TOKEN\` optionnel (vérif des rôles via OAuth utilisateur)
6. \`DISCORD_GUILD_ID\` = ID du **serveur** Discord (pas l'ID du rôle)
7. \`DISCORD_REQUIRED_ROLE_ID\` = ID du rôle requis pour accéder au panel

---

## Structure du pack

\`\`\`
${INSTALL_DIR}/
  hub/dist/           Backend compilé (API + socket.io + payloads)
  hub/data/           store.json (comptes, serveurs) — créé au runtime
  hub/.env            Secrets (ne jamais commit)
  public/             Panel statique (Vite build)
  private/templates/  Templates payload (non servis en HTTP)
  private/payloads/   Sidecars lua/js
  nginx.conf
  educational-socket.service
  install.sh
\`\`\`

Les chemins \`/templates\`, \`/payloads\`, \`/private\`, \`/.env\` renvoient **404**
(nginx + hub).

---

## Flux réseau

\`\`\`
Admin (navigateur)  ──HTTPS──►  nginx  ──►  hub:3099  ──►  public/ + /api + /bridge
Serveur FiveM       ──HTTPS──►  nginx  ──►  hub:3099  ──►  socket.io (payload)
\`\`\`

Les serveurs FiveM doivent pouvoir joindre **${PROD_DOMAIN}:443** en sortie.
Aucune IP whitelist côté hub par défaut.

---

## Mise à jour

1. Sur ta machine de build : \`node scripts/pack-prod.mjs\`
2. Rsync vers le VPS (garde \`hub/data\` et \`hub/.env\`)
3. \`sudo -u www-data bash ${INSTALL_DIR}/install.sh\`
4. \`sudo systemctl restart educational-socket\`

Après mise à jour du payload FiveM : **re-télécharger** depuis le panel et
redémarrer FXServer.

---

## Dépannage

| Problème | Piste |
|----------|--------|
| 502 Bad Gateway | \`systemctl status educational-socket\`, hub pas démarré |
| Login Discord boucle | \`DISCORD_REDIRECT_URI\` ≠ URL portal Discord |
| Cookies / CSRF | \`PANEL_ORIGIN\` doit être \`${PROD_URL}\` (pas trailing slash) |
| FiveM ne connecte pas | \`PUBLIC_HUB_URL\`, firewall 443, certificat SSL valide |
| \`HUB_IDENTITY_SECRET\` | min. 24 caractères, ne change pas après des payloads installés |

Logs : \`journalctl -u educational-socket -f\`

---

## Sécurité

- \`COOKIE_SECURE=1\` en prod (HTTPS obligatoire)
- \`ALLOW_PASSWORD_LOGIN=0\` (Discord only)
- Permissions : private/ et hub/.env en 600/700, service www-data
- Ne publie jamais \`hub/.env\` ni \`private/\`
`

fs.writeFileSync(path.join(out, 'README.md'), readme, 'utf8')

const lireMoi = `Bande Z (BD FIVEM) — production (${PROD_DOMAIN})
=====================================

Lis README.md pour l'installation complète.

Résumé :
  - UN seul domaine : ${PROD_URL}
  - Pas besoin d'un sous-domaine hub séparé
  - nginx → 127.0.0.1:3099 (panel + API + FiveM)

  cd ${INSTALL_DIR} && sudo -u www-data bash install.sh
  sudo systemctl enable --now educational-socket
`

fs.writeFileSync(path.join(out, 'LIRE-MOI.txt'), lireMoi, 'utf8')

console.log('')
console.log('Production pack ready:')
console.log(' ', out)
console.log(' Domain:', PROD_DOMAIN)

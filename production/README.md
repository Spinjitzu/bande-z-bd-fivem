# Bande Z (BD FIVEM) — installation production

Panel + hub pour **example.invalid**.

Ce dossier contient uniquement ce qu'il faut en prod (pas de sources, pas de Vite,
pas de fivem-extension). Généré par `node scripts/pack-prod.mjs`.

---

## Un seul domaine suffit (pas un sous-domaine hub séparé)

**Tu n'as pas besoin d'un autre sous-domaine pour le hub.**

En production, **un seul processus Node** (le hub) sert tout sur le port local
**3099** :

| Chemin | Usage |
|--------|--------|
| `https://example.invalid/` | Interface web (panel) |
| `https://example.invalid/api/*` | API REST + login Discord |
| `https://example.invalid/socket.io` | WebSocket panel + serveurs FiveM |

Nginx fait le HTTPS public et reverse-proxy vers `127.0.0.1:3099`.
Le port **3099 ne doit pas être exposé** sur Internet.

Dans `hub/.env`, mets le **même URL** pour :

- `PUBLIC_HUB_URL=https://example.invalid` — URL embarquée dans les payloads FiveM
- `PANEL_ORIGIN=https://example.invalid` — origine autorisée (cookies, CORS)

Un second sous-domaine (ex. `hub.example.invalid.fr`) n'est **pas nécessaire**.
Tu peux en ajouter un plus tard pour isoler le trafic FiveM, mais ça complique
Discord OAuth, les cookies et la config — **garde tout sur
`example.invalid`**.

---

## Prérequis VPS (Ubuntu 22/24)

- Node.js **20+** (`node -v`)
- nginx
- certbot (`python3-certbot-nginx`)
- Nom DNS **A** : `example.invalid` → IP du VPS
- Ports ouverts : **22**, **80**, **443**

---

## Installation rapide

### 1. Copier le pack sur le serveur

Sur le VPS :

```bash
sudo mkdir -p /var/www/educational
sudo rsync -a --delete ./ /var/www/educational/
# ou: sudo cp -a production/. /var/www/educational/
sudo chown -R www-data:www-data /var/www/educational
```

### 2. Configurer l'environnement

```bash
cd /var/www/educational
sudo -u www-data bash install.sh
# crée hub/.env depuis .env.example — édite puis relance
sudo nano /var/www/educational/hub/.env
```

**Variables obligatoires :**

```env
NODE_ENV=production
PORT=3099
PUBLIC_HUB_URL=https://example.invalid
PANEL_ORIGIN=https://example.invalid
HUB_IDENTITY_SECRET=<génère avec: openssl rand -hex 32>
COOKIE_SECURE=1
ALLOW_PASSWORD_LOGIN=0
```

**Discord (login obligatoire en prod) :**

```env
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
DISCORD_BOT_TOKEN=
DISCORD_GUILD_ID=
DISCORD_REQUIRED_ROLE_ID=
DISCORD_REDIRECT_URI=https://example.invalid/api/auth/discord/callback
```

### 3. Installer les dépendances Node

```bash
cd /var/www/educational
sudo -u www-data bash install.sh
```

### 4. nginx + HTTPS

```bash
sudo cp /var/www/educational/nginx.conf /etc/nginx/sites-available/educational-socket
sudo ln -sf /etc/nginx/sites-available/educational-socket /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d example.invalid
```

Si certbot échoue avant le premier certificat, commente temporairement les lignes
`ssl_certificate` dans nginx, utilise seulement `listen 80`, puis relance
certbot.

### 5. systemd

```bash
sudo cp /var/www/educational/educational-socket.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now educational-socket
sudo systemctl status educational-socket
```

### 6. Vérifications

```bash
curl -sS https://example.invalid/health
# {"ok":true}

curl -sS -o /dev/null -w "%{http_code}" https://example.invalid/templates/
# 404
```

Ouvre **https://example.invalid** → login Discord → télécharge le payload → installe sur
FXServer.

---

## Discord Developer Portal

1. [Discord Developer Portal](https://discord.com/developers/applications) → ton app
2. **OAuth2 → Redirects** : ajoute exactement  
   `https://example.invalid/api/auth/discord/callback`
3. **OAuth2 → URL Generator** : scopes `identify` + `guilds.members.read`
4. Copie **Client ID** et **Client Secret** dans `.env`
5. `DISCORD_BOT_TOKEN` optionnel (vérif des rôles via OAuth utilisateur)
6. `DISCORD_GUILD_ID` = ID du **serveur** Discord (pas l'ID du rôle)
7. `DISCORD_REQUIRED_ROLE_ID` = ID du rôle requis pour accéder au panel

---

## Structure du pack

```
/var/www/educational/
  hub/dist/           Backend compilé (API + socket.io + payloads)
  hub/data/           store.json (comptes, serveurs) — créé au runtime
  hub/.env            Secrets (ne jamais commit)
  public/             Panel statique (Vite build)
  private/templates/  Templates payload (non servis en HTTP)
  private/payloads/   Sidecars lua/js
  nginx.conf
  educational-socket.service
  install.sh
```

Les chemins `/templates`, `/payloads`, `/private`, `/.env` renvoient **404**
(nginx + hub).

---

## Flux réseau

```
Admin (navigateur)  ──HTTPS──►  nginx  ──►  hub:3099  ──►  public/ + /api + /bridge
Serveur FiveM       ──HTTPS──►  nginx  ──►  hub:3099  ──►  socket.io (payload)
```

Les serveurs FiveM doivent pouvoir joindre **example.invalid:443** en sortie.
Aucune IP whitelist côté hub par défaut.

---

## Mise à jour

1. Sur ta machine de build : `node scripts/pack-prod.mjs`
2. Rsync vers le VPS (garde `hub/data` et `hub/.env`)
3. `sudo -u www-data bash /var/www/educational/install.sh`
4. `sudo systemctl restart educational-socket`

Après mise à jour du payload FiveM : **re-télécharger** depuis le panel et
redémarrer FXServer.

---

## Dépannage

| Problème | Piste |
|----------|--------|
| 502 Bad Gateway | `systemctl status educational-socket`, hub pas démarré |
| Login Discord boucle | `DISCORD_REDIRECT_URI` ≠ URL portal Discord |
| Cookies / CSRF | `PANEL_ORIGIN` doit être `https://example.invalid` (pas trailing slash) |
| FiveM ne connecte pas | `PUBLIC_HUB_URL`, firewall 443, certificat SSL valide |
| `HUB_IDENTITY_SECRET` | min. 24 caractères, ne change pas après des payloads installés |

Logs : `journalctl -u educational-socket -f`

---

## Sécurité

- `COOKIE_SECURE=1` en prod (HTTPS obligatoire)
- `ALLOW_PASSWORD_LOGIN=0` (Discord only)
- Permissions : private/ et hub/.env en 600/700, service www-data
- Ne publie jamais `hub/.env` ni `private/`

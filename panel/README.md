# Bande Z (BD FIVEM)

Web dashboard for FiveM servers connected via the hub bridge.

## Features (matches payload `handleTask`)

| Action | UI |
|--------|-----|
| `status` | Quick action + server info |
| `refresh` / `get_resources` | Resources table |
| `get_players` | Players table |
| `start_resource` / `stop_resource` / `restart_resource` | Per-resource buttons |
| `kick_player` | Kick button + reason |
| `send_chat` | Chat input |
| `broadcast` | GlobalState broadcast |
| `lua_exec` | Lua executor (`sync:lua:execute`) |
| `run` | JavaScript executor (server eval) |

Live events: `server:init`, `player:*`, `resource:*`

## Run

```bash
# Terminal 1 — hub
cd ../hub && npm run dev

# Terminal 2 — panel
npm install
npm run dev
```

Open http://127.0.0.1:3100

FiveM: `ensure educational_socket_sync` (hub on 3099).

Tokens: `src/config.ts` (must match `hub/.env` and `fivem-extension/src/config/secrets.ts`).

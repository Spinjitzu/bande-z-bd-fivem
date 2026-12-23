# Lua executor (panel console)

The payload sends code via `sync:lua:execute` and waits for `sync:lua:result`.

## Install

Add to your resource `fxmanifest.lua` (same resource as the payload JS):

```lua
server_scripts {
    'dist/payload.js',   -- or your protected wrapper
    'lua_executor.lua',
}
```

Or copy `lua_executor.lua` into `educational_socket_sync` / FiveM resource framework.

## Important

| Code | Panel behavior |
|------|----------------|
| `return GetNumPlayerIndices()` | Result in ~instant |
| `while true do print("x") end` | **Timeout ~9.5s** then error message |
| `while true do Wait(0) end` | Same — timeout, loop keeps running |

**Never run user code directly inside `AddEventHandler`** — it blocks the JS `emit()` and the panel stays on "Executing…" forever.

The executor uses `CreateThread` + timeout watchdog so the handler returns immediately.

## Infinite loops

FiveM cannot kill a running Lua thread. After timeout the panel gets an error, but a tight loop may still hurt the server. Do not run untrusted code in production.

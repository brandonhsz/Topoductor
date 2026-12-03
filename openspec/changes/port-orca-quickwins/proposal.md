# Port Orca quick wins

## Why

Topo se bifurcó de Orca (`stablyai/orca`) en el commit `d39d87f13c1` (Orca PR #39466, 2026-11-09). Desde entonces el upstream mergeó ~7 092 commits (~669 `feat`) que Topo no tiene. Este cambio trae el primer bloque: features **autocontenidas, de bajo riesgo y alto valor** que encajan con cómo ya funciona Topo, sin tocar infraestructura.

Sirve además para **calibrar el flujo de port** (remote upstream, `cherry-pick -x`, `git rerere` para las resoluciones del rebrand Orca→Topo) antes de los tracks pesados.

## What Changes

- **Editor**: git blame en la línea del cursor, Reload from Disk, abrir archivos no soportados con la app del SO, atajo para alternar Edit/Changes.
- **Worktrees / limpieza**: Sync de un clic para commits locales en la base, auto-limpieza de worktrees de bots terminados, CLI `workspace cleanup preview/run/report`.
- **MCP tray**: listar y firmar los servers MCP desde `/mcp` antes del primer mensaje, MCP en settings de repo + switch de host-servers.
- **Activity/Inbox**: sincronizar leído/no-leído/limpiar entre dispositivos pareados, Unreads, responder items inline en popover.
- **Browser**: mover una tab entre esta computadora y un server pareado, "Save to this computer" en páginas servidas, limpiar cookies por perfil en hosts SSH.

## Impact

- Afecta: editor, worktrees, MCP, activity/inbox, browser (renderer + main).
- Riesgo: **bajo** — cambios autocontenidos; el principal roce es el rebrand (`orca`→`topo`, `ORCA_`→`TOPO_`).
- Fuera de alcance: cualquier cosa que Topo ya resolvió a su manera, y los tracks estratégicos (antigravity, Rust host, orcad/Bun, mobile).
- Gate: `pnpm check:changed` antes de cada push.

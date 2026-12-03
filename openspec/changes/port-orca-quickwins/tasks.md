# Tasks — Port Orca quick wins

> Upstream: remote `orca-upstream` → `stablyai/orca`. Punto de bifurcación: `d39d87f13c1`.
> Flujo por commit: `git cherry-pick -x <sha>`, resolver rebrand (`orca`→`topo`, `ORCA_`→`TOPO_`), `git rerere` activo.

## 1. Setup del flujo de port

- [x] Confirmar remote `orca-upstream` y fetch de `main`
- [x] Activar `git config rerere.enabled true`
- [x] Crear rama `brandonhsz/port-orca-quickwins` desde `main`

## 2. Editor

- [ ] ⛔ `0f0fc6e19b5` git blame en la línea del cursor (#42982) — BLOQUEADO: reestructuración del dir editor + rename `orca-profiles`. Reimplementar desde referencia (despriorizado)
- [ ] ⛔ `db72e46f528` Reload from Disk en el header del editor (#51194) — BLOQUEADO: misma reestructuración (despriorizado)
- [x] `ef26fd8ea3c` abrir archivo no soportado con la app por defecto (#40971) — portado, tc:web verde (commit `1e449aaf5bb`). Remap: `@/runtime/errors/ipc-error`→`@/lib/ipc-error`, `@/app-shell/chrome/desktop-window-chrome`→`@/lib/desktop-window-chrome`; rebrand "Orca server"→"Topo server"
- [ ] ⛔ `1b798754319` atajo bindable para alternar Edit/Changes (#11144) — BLOQUEADO: dir editor reestructurado + esquema i18n distinto (hashes vs semántico) + rename `canUseChangesModeForFile`→`canToggleChangesModeForFile`. Cherry-pick abortado; reimplementar desde referencia (bajo valor)

## 3. Worktrees / limpieza

- [ ] `04643024955` Sync de un clic para commits locales en la base (#54303)
- [ ] `5b5535aa565` auto-limpiar worktrees de bots terminados por defecto (#54246)
- [ ] `255716e31da` CLI `workspace cleanup preview/run/report` (verificar hash al portar)

## 4. MCP tray

- [ ] `b56042e1934` MCP en settings de repo + switch de host-servers (#48940)
- [ ] `fabb410e2f1` turn on MCP servers (#48972)
- [ ] `bd6f5b4fd4a` listar servers MCP del chat en `/mcp` antes del 1er mensaje (#50908)
- [ ] `2a929a3d9b1` chequear y firmar servers desde `/mcp` antes del 1er mensaje (#51236)
- [ ] Verificar que no choque con el MCP-a-Claude-Code propio de Topo (#15)

## 5. Activity / Inbox

- [ ] `abfa25021ac` conservar filas leídas, Unreads, seleccionar y limpiar (#54436)
- [ ] `acb4aa3e5a6` sync leído/no-leído/limpiar entre dispositivos pareados (#54442)
- [ ] `af764a697f4` responder items del bot inline en popover anclado (#53568)

## 6. Browser

- [ ] `6627dcf5ff6` mover una tab entre esta computadora y un server pareado (#47957)
- [ ] `aca315dc607` "Save to this computer" en descargas de páginas servidas (#48029)
- [ ] `fd60d2198ca` limpiar cookies por perfil en hosts SSH (#47955)

## 7. Cierre

- [ ] `pnpm tc` + `pnpm check:changed` en verde
- [ ] Abrir PR, revisar en sesión, mergear

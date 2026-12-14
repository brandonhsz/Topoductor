# Estrategia de port Orca→Topo (hallazgo de tractabilidad)

> Fecha: 2026-12-03. Resumen empírico tras portar el primer feature (PR #55) y sondear el resto.

## Regla de tractabilidad

Lo que decide si un commit de upstream se puede **cherry-pickear** o hay que **reimplementar** NO es el tamaño, sino si Topo todavía tiene los archivos que el commit toca:

- **Topo YA tiene el subsistema** → el commit aterriza (cherry-pick + resolver i18n por unión + remapear imports sueltos). **Porteable.**
- **El feature vive en un área que Topo reestructuró/renombró** → los archivos modificados ya no existen en main (`DU`, "Deleted by Us") → cherry-pick imposible → **reimplementación desde referencia.**

## Mapa medido (archivos modificados que YA NO existen en main)

| Área                                   | Faltantes                    | Veredicto                                                  |
| -------------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| **Antigravity**                        | 0–2 de 2–5 por commit        | ✅ **Cherry-pickable** (Topo ya tiene 176 archivos de agy) |
| Editor (git blame, toggle, reload)     | dir reestructurado a subdirs | ⛔ Reimplementar                                           |
| Activity / bots (inline popover)       | 10/12 archivos `DU`          | ⛔ Reimplementar                                           |
| MCP tray (#48940/#48972/#50908/#51236) | 85–90% faltan                | ⛔ Reimplementar                                           |
| Browser (move tab, #47957)             | ~40% faltan + RPC            | ⛔ Mixto/difícil                                           |
| Capa RPC generada                      | 6/16 quickwins la tocan      | ⛔ Regen, no merge                                         |

Único cherry-pick limpio de quickwins: `ef26fd8ea3c` (ya en main, PR #55).

## Plan reencuadrado

1. **Priorizar los tracks "Topo ya lo tiene"** → **Antigravity catch-up** es ahora el track de mayor tractabilidad, no el de en medio. Cherry-pick en orden cronológico, verificando por **CI** (no local; restricción de RAM).
2. **Rust terminal-host / orcad Bun**: son subsistemas NUEVOS en `native/` → snapshot de crates, sin colisión con reestructuración. Porteable como se planeó.
3. **Quickwins UI restantes y mobile**: reimplementación desde referencia, una a una, cuando haya forma de verificar (CI o máquina con RAM). Despriorizados.

## Restricción operativa

No correr tests localmente (RAM limitada del usuario). Verificación por CI en GitHub. El e2e del repo además construye la app (~4–5 min) y corre Electron headless.

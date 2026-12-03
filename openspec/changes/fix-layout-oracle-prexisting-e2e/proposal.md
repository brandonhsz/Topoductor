# Fix pre-existing layout-oracle e2e failures

## Why

Dos journeys de `tests/e2e/workspace-layout-oracle.spec.ts` (`host-split-reactivation`, `sleep-quit-resume`) fallan de forma determinista en `expect(row).toBeVisible()` → `element(s) not found`.

Verifiqué que es **pre-existente en `main`** (no regresión): construí `origin/main` sin cambios y corrí esos 2 journeys headless; fallan idénticamente. El job `layout oracle / changed e2e specs` solo corre cuando un cambio toca código que la app entera cubre, por eso la rotura estuvo dormida.

Para desbloquear PR #55 se pusieron en **quarantine** (`test.fixme` condicional por scenario id). Este change rastrea el **arreglo de causa raíz** y la salida del quarantine.

## What Changes

- Diagnosticar por qué `row` no aparece en esos 2 journeys (reactivación de host-split y sleep→quit→resume de panes). Sospecha: daño del rebrand Orca→Topo en el guardado/restauración de layout o en selectores/markers.
- Arreglar la causa raíz.
- Quitar los ids de `QUARANTINED_SCENARIO_IDS` en el spec y confirmar que pasan.

## Impact

- Afecta: `tests/e2e/workspace-layout-oracle.spec.ts` y el código de layout/host-split/sleep-resume que corresponda.
- Riesgo: medio — toca restauración de layout de workspaces.
- Nota de RAM: el e2e de este repo construye la app (~4–5 min) y corre Electron headless; validar en CI o en una máquina con RAM holgada.

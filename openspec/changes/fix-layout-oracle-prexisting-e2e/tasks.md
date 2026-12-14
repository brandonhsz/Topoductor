# Tasks — Fix layout-oracle pre-existing e2e failures

## 1. Diagnóstico (en máquina con RAM holgada o CI)

- [ ] Repro con traza: `host-split-reactivation` y `sleep-quit-resume` (artefactos `test-failed-1.png` + trace de Playwright)
- [ ] Identificar qué `row` (locator) no aparece y en qué paso del journey
- [ ] Comparar contra un journey que sí pasa (p.ej. `restart-restore`) para aislar la diferencia

## 2. Causa raíz

- [ ] Determinar si es daño del rebrand (selectores/markers/paths renombrados) o lógica de restauración de layout
- [ ] Arreglar

## 3. Salir del quarantine

- [ ] Quitar `'host-split-reactivation'` y `'sleep-quit-resume'` de `QUARANTINED_SCENARIO_IDS` en `tests/e2e/workspace-layout-oracle.spec.ts`
- [ ] Confirmar verde en CI (job `layout oracle / changed e2e specs`)

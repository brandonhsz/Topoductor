# Tasks — Antigravity catch-up

> Topo YA tiene Antigravity. Esto sincroniza ~145 commits de upstream desde `d39d87f13c1`.
> Rango upstream: `git log --oneline d39d87f13c1..orca-upstream/main | grep -iE 'antigravity|\bagy\b'`

## 1. Auditoría del delta

- [ ] Generar lista completa de los ~145 commits de antigravity y clasificarlos: runtime ACP / native-chat / uso / UX / fixes
- [ ] Marcar los que Topo ya aplicó por su cuenta (evitar duplicar)
- [ ] Confirmar decisión de producto: Antigravity sigue como proveedor de primera clase
- [ ] Crear rama `brandonhsz/port-orca-antigravity-catchup`

## 2. Runtime ACP (prioridad alta)

- [ ] `715e4321dc6` chats sobre Antigravity ACP server 1.5.0 en toda plataforma (#43938)
- [ ] Cadena de manejo de cuentas/tokens/keyring (headless Linux): `5a6ab254540` (#44430), `5832300fd1a` (#43941), `491eaa8f1e2` (#43940), `d840256c353` (#44538)
- [ ] `98f9479155c` 401 streamed como error de turno (#44517)
- [ ] `294ff590e08` lanzar familia de modelo con `--effort` (#44559)

## 3. Native chat

- [ ] `cce58aadb6e` subagentes y swarm workers en native chat (#55018)
- [ ] `d816232198a` skills de agy en el slash picker (#42572)
- [ ] `46b91ea0e84` mostrar modelo agy / ocultar overlays de chats ocultos (#43328)
- [ ] `306db8484a5` listar modelos en el picker según la cuenta (#43363)

## 4. Uso y UX

- [ ] `8ab71e14123` usage tracking por defecto (#54408)
- [ ] `0ec69247c2e` medidor de uso tras disclaimer opt-in (#53523)
- [ ] `3867e921d01` títulos de chat con IA opt-in
- [ ] `f9984c1d137` aceptar respuestas de texto libre en question cards (#42894)

## 5. Backlog de fixes (cronológico)

- [ ] Portar el resto de `fix(antigravity)` / `fix(acp)` en orden, en lotes revisables
- [ ] `dd629b95ed4` historial IDE de Antigravity en mobile (#44032) — coordinar con track mobile

## 6. Cierre

- [ ] Tests `acp-structured-antigravity` + `pnpm check:changed` en verde
- [ ] PR por lotes (runtime → native-chat → uso/UX → fixes), revisar y mergear

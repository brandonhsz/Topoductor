# Port Orca Antigravity catch-up

## Why

Topo **ya tiene** el proveedor Antigravity (`agy`): ~176 archivos en el árbol actual (dialecto ACP `antigravity-dialect.ts`, fixtures, agent-hooks, trust, docs). Lo que falta no es construirlo sino **ponerlo al día**: desde la bifurcación (`d39d87f13c1`, 2026-11-09) el upstream lleva ~145 commits de Antigravity, en su mayoría `fix` de estabilización más algunos `feat` de valor.

Es el track estratégico con **mejor relación valor/esfuerzo**: scaffolding ya presente, cambios acotados a `acp`/`antigravity`/`native-chat`, poco roce con el rebrand.

## What Changes

- **Runtime ACP**: correr chats sobre Antigravity ACP server 1.5.0 en todas las plataformas; manejo de cuentas, tokens y keyring (headless/Linux); reintentos y errores de turno.
- **Native chat**: exponer subagentes y swarm workers de agy; mostrar el modelo agy; listar skills de agy en el slash picker; carrusel de imágenes.
- **Uso**: usage tracking por defecto y medidor de uso (tras disclaimer opt-in).
- **UX**: títulos de chat con IA opt-in; preguntas de opción libre; settings aplanados.
- **Backlog de fixes**: el grueso de los ~145 commits son correcciones de robustez a portar en orden cronológico.

## Impact

- Afecta: `src/main/acp/**` (dialecto antigravity), agent-hooks, native-chat, settings, mobile (historial IDE de agy).
- Riesgo: **medio** — volumen alto de commits, pero acotados y sobre código que Topo ya tiene.
- Dependencia: ninguna con los otros tracks.
- Decisión previa: confirmar que Avena quiere mantener Antigravity como proveedor de primera clase (si no, este track se cancela).
- Gate: `pnpm check:changed` + los tests de `acp-structured-antigravity`.

# Port Orca Rust terminal-host

## Why

Orca reemplazó su host de terminal en Node por un daemon **PTY nativo en Rust** (`orca-terminal-host`) más un watcher nativo (`orca-sidecar`), con handover de PTY en vivo sin cortes (SCM_RIGHTS), flow control, paridad en Windows y +10k tests de property/fuzz. Topo **no tiene nada de esto**: solo 7 archivos Rust (agent-hook/cli-launcher de Windows).

Es la apuesta de **perf y estabilidad de terminal** más grande. Es un proyecto propio de varias semanas: crates Rust + integración TS + empaquetado cross-platform + code signing. Se hace detrás de flag y por fases, igual que lo hizo el upstream.

## What Changes

- Nuevo crate `native/orca-sidecar` (watcher) → en Topo `native/topo-sidecar`, flag `TOPO_USE_RUST_WATCHER`.
- Nuevo crate `native/orca-terminal-host` (PTY daemon) → `native/topo-terminal-host`, flag `TOPO_USE_RUST_DAEMON`.
- Integración TS del daemon: flow control, `visibleProjection`, foreground inspection, migración idle Node→Rust, guard de paridad de protocolo.
- Handover en vivo SCM_RIGHTS (Node→Rust y Rust→Rust).
- Empaquetado y firma como "Topo Terminal Host.app" para conservar los permisos TCC de macOS.
- Default-ON en macOS/Linux + telemetría PostHog + paridad Windows.

## Impact

- Afecta: `native/` (crates Rust nuevos), capa daemon TS, build/packaging (electron-builder, firma), CI.
- Riesgo: **alto** — subsistema nativo nuevo, transversal, con toolchain Rust y firma. Choca con el rebrand en rutas/env.
- Dependencias: ninguna de entrada, pero **habilita** el track `port-orca-orcad-bun`.
- Estrategia: copiar los crates como **snapshot** desde upstream y luego aplicar los commits de integración TS (más rápido que 16 cherry-picks interdependientes).
- Gate: smoke test de terminal-host + `pnpm check` + pruebas manuales por plataforma.

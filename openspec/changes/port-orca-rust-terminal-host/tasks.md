# Tasks — Rust terminal-host (por fases, detrás de flag)

> Estrategia: snapshot de los crates desde `orca-upstream/main` + aplicar commits de integración TS.
> Rebrand: `orca-terminal-host`→`topo-terminal-host`, `orca-sidecar`→`topo-sidecar`, `ORCA_USE_RUST_*`→`TOPO_USE_RUST_*`.

## 0. Setup

- [ ] Verificar toolchain Rust + targets cross-platform en CI
- [ ] Crear rama `brandonhsz/port-orca-rust-terminal-host`
- [ ] Decidir nombres finales de crates/flags/app bundle

## 1. Sidecar (watcher nativo)

- [ ] Snapshot crate `native/orca-sidecar` → `native/topo-sidecar`
- [ ] `ca70120ed06` sidecar Rust tras `TOPO_USE_RUST_WATCHER` (#52910)
- [ ] `fb29b84ac87` paridad cross-platform, packaging, default-ON (#52943)
- [ ] `cf11d5b067a` backend inotify Linux directo (#53017)
- [ ] `54ef1079815` delivery acotado + control plane priorizado (#53069)
- [ ] `d37d5608fe3` canary de delivery + build Linux musl estático (#53097)

## 2. Terminal-host Fase 1 (daemon PTY)

- [ ] Snapshot crate `native/orca-terminal-host` → `native/topo-terminal-host`
- [ ] `5d6ea21fa1b` daemon PTY Rust Fase 1 (#53459)
- [ ] `00c878f7611` fix VT scrollback/wide-char wrap/socket leak/fenced kill (#53566)

## 3. Terminal-host Fase 2 (opt-in)

- [ ] `0d4d5a20abf` flow control, visibleProjection, foreground, `TOPO_USE_RUST_DAEMON` opt-in (#53472)
- [ ] `643c1812d3c` packaging, migración idle Node→Rust, guard de paridad (#53596)
- [ ] `6c2a5414e66` resolver los 6 P1 del daemon Rust (#53633)

## 4. Handover en vivo + endurecimiento

- [ ] `2d0c767ccf3` handover SCM_RIGHTS sin cortes (Node→Rust & Rust→Rust) + 10k fuzz (#53658)
- [ ] `dba1c3d6196` issues release-blocking de daemon/handover (#53832)

## 5. Default-ON + firma

- [ ] `7307d4484de` default-ON macOS/Linux + telemetría + paridad Windows (#53693)
- [ ] `e93003cd8f5` relay daemon Node dedicado lazy cuando el PTY host es Rust (#54522)
- [ ] `6d2418fc781` launch durable + default-ON (#54541)
- [ ] `2330c43d45f` firmar como "Topo Terminal Host.app" para conservar TCC (#54923)

## 6. Cierre

- [ ] Smoke test de terminal-host en mac/Linux/Windows
- [ ] `pnpm check` en verde; rollout gradual por flag antes de default-ON

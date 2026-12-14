# Port Orca orcad Bun (zero-Node runtime)

## Why

Orca empaquetó su daemon `orcad` como ejecutable **standalone con Bun, sin Node**, con los daemons en Rust, para deploy en macOS/Linux/Windows. Para Topo esto importa específicamente por el **Topoductor server**, donde Topo corre como runtime del host (ver memoria `topoductor-server`): un runtime zero-Node simplifica el deploy y reduce la superficie del server.

Topo no tiene `orcad` hoy. Este track va **después** del Rust terminal-host, porque el deploy Bun depende de que los daemons Rust ya existan.

## What Changes

- Build `orcad` compilado con Bun + daemons Rust como root de runtime.
- Resolver rutas de entry de worker/child para ejecutables compilados con Bun (`--aot`).
- Cerrar gaps de paridad del runtime Bun: CLI shim, hijos forked, escáner del AI vault.
- Deploy zero-Node standalone cross-platform + PTY Rust por defecto en Windows.
- Template/tarball standalone + switch de CI.

## Impact

- Afecta: daemon `orcad`, runtime de workers, build/CI, deploy del Topoductor server.
- Riesgo: **alto** — cambio de runtime; requiere el track Rust terminal-host completo.
- Dependencia dura: `port-orca-rust-terminal-host`.
- Validación clave: desplegar en el Topoductor server (adminavena@100.122.131.57) y correr el pipeline existente.
- Gate: smoke test de deploy standalone + paridad de runtime.

# Tasks — orcad Bun (zero-Node)

> Depende de `port-orca-rust-terminal-host` (daemons Rust ya presentes).
> Rebrand: `orcad`→`topod` (confirmar nombre; ya existe referencia a `topod` en CI).

## 0. Setup

- [ ] Confirmar que el track Rust terminal-host está mergeado
- [ ] Verificar toolchain Bun + `bun build --compile` en CI
- [ ] Crear rama `brandonhsz/port-orca-orcad-bun`

## 1. Base del runtime Bun

- [ ] `a3e99f032c6` descubrir daemons Rust hermanos + root de runtime compilado con Bun (#53857)
- [ ] `270d36b2519` build orcad standalone compilado con Bun + daemons Rust + smoke live (#53901)
- [ ] `445880f8d7c` resolver entry de worker/child para ejecutables Bun + flag `--aot` (#53891)

## 2. Paridad del runtime

- [ ] `be8d95e38d4` cerrar gaps: CLI shim, hijos forked, escáner AI vault (#54720)
- [ ] `ddd033e578d` deploy zero-Node cross-platform + PTY Rust default en Windows (#54771)
- [ ] `bea9cdd3bec` resolver release blockers de daemon Rust + Bun standalone (#54890)

## 3. Empaquetado y CI

- [ ] `aa4c1923ded` template zero-Node standalone, tarball y switch de CI (#54917)

## 4. Validación en el Topoductor server

- [ ] Desplegar el runtime standalone en `adminavena@100.122.131.57`
- [ ] Correr el pipeline existente (echo/estructurado) y comparar con el runtime Node
- [ ] Decidir rollout: standalone como default del server vs opt-in

## 5. Cierre

- [ ] Smoke test de deploy en mac/Linux/Windows + `pnpm check` en verde

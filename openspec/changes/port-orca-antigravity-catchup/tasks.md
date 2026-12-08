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

## Lote 1 — portado (rama `brandonhsz/port-orca-antigravity-1`)

Cherry-picks tractables (archivos presentes en Topo), rebrand orca→topo aplicado, lint-gate local (oxlint/ast-grep/oxfmt) en verde. Verificación de tests: solo por CI (restricción de RAM).

- [x] `5c5cd9344a9` unwrap del wrapper `sh -c` al capturar el proceso de hook de Antigravity (#40153) — resuelto conflicto en `hook-process-capture.ts` tomando la lógica nueva del fix (Linux+macOS) rebrandeada.
- [x] `08f4f03d390` mantener conexiones locales gestionadas fuera de proxies (#41511) — rebrand `@orca/process-host`→`@topo/process-host`.
- [x] `557aec5dd06` honrar reglas de usuario en chats de Antigravity gestionados (#41504) — import muerto `withAcpStartupDiagnostic` descartado (Topo lo removió); `acp-structured-options.ts` recortado 1 línea de código para no romper `max-lines` (inline de `confirmed`).
- [x] `b57fbb5b452` mostrar opciones de effort para familias de modelo no activas (#42282) — portado SOLO `EFFORT_LEVELS`+`familyEfforts` (el delta real del commit).

### Diferido (no tractable / fuera de alcance)

- [ ] `1a4b0c76b18` match del acrónimo AGY en new worktree/new tab (#41128) — modifica `split-pane-landing-agents.tsx`, que Topo **reestructuró (DU)** → requiere reimplementación, no cherry-pick.
- [ ] Sub-feature `promptErrorDetail` de Antigravity (parseo de errores de Cloud Code Assist API) — preexistente en upstream, no en Topo. Depende de `acpErrorDataWords`, que Topo hizo **función privada local** en `acp-prompt-failure.ts` (no exportada). El interface `AcpDialect` ya tiene el slot opcional `promptErrorDetail?`; para portarlo habría que exportar `acpErrorDataWords` o inlinar un equivalente. Deferido.

> **Estado lote 1:** mergeado a `main` como squash #57 (2026-12-04). Único check rojo `persistence (macos-15)` por no-asignación de runner de GitHub (infra), con persistence verde en `macos-15-intel` y `ubuntu-22.04`; `main` sin branch protection.

## Lote 2 — runtime ACP (PR #65, apilado→rebaseado sobre main)

- [x] `715e4321dc6` correr chats sobre Antigravity ACP server **1.5.0** en toda plataforma (#43938) — bump de pins 1.4.1→1.5.0; `sessionMeta.antigravity.disabledTools:['run_workflow']` coexiste por diseño con el `resolveSessionMeta` del lote 1.
- [x] `5a6ab254540` usar el token file de agy cuando el keyring headless de Linux es inalcanzable (#44430) — rebrand `@orca/process-host`; mock de `node:fs/promises`.
- [x] `5832300fd1a` mantener la cuenta agy seleccionada lanzable tras reescritura de login (#43941) — archivo nuevo `native-account-rewritten-login.ts`.
- [x] `491eaa8f1e2` dejar que un host agy sano sirva chats pese a un marcador keyring-fallback (#43940) — conflicto AA en el test: conservado el test de Topo (`selectAcpHostAccountHome`) + añadido el caso `hasAgyCredential` adaptado a async.

### Diferido lote 2 (Topo reestructuró estas áreas)

- [ ] `d840256c353` Windows `AppData\Local` en fallback CLI discovery (#44538) — `src/shared/shell/command-resolution/node-cli-command-resolution.ts` ausente en Topo.
- [ ] `98f9479155c` reportar 401 streamed como turn error (#44517) — `hermes-dialect.ts` ausente; `acp-turn-failures`/timeline divergen.
- [ ] `294ff590e08` lanzar familia de modelo con `--effort` (#44559) — `catalog-providers/agent-session-option-catalog-antigravity.ts` reestructurado.

### Lección de proceso

El chequeo de tractabilidad debe verificar **resolución de imports** (módulos y named-exports) de los archivos nuevos, no solo existencia de archivos. Lote 1 falló typecheck en CI por `overlayEnvironmentVariables` (módulo `shared/environment-overlay` no portado) e `isDescendantOrEqualExact` (Topo lo hizo privado). Corregido y aplicado como gate previo al push en lote 2.

## Lote 3 — native chat (PR #67, mergeado a main)

- [x] `46b91ea0e84` mostrar modelo agy / ocultar overlays de chats ocultos (#43328) — 6 primitivas shadcn (command/context-menu/dialog/hover-card/select/sheet) resueltas tomando upstream (+`usePortalContainer`) y reescribiendo paths de Topo (`@/lib/class-names`→`@/lib/utils`, `@/lib/overlay-interaction/overlay-focus-ownership`→`@/lib/overlay-focus-ownership`); `StructuredAgentSessionPaneOverlayLayer` adaptado envolviendo `NativeChatView` en `<ActivityPortalContainer>` (nuevo componente) sobre el `RetainedPaneHost` de Topo (se descartaron NativeChatPaneLifetime/HostOutageOwner/ComposerEditorOwner/Activity que Topo no tiene).

## Lote 4 — ACP/Antigravity fixes (PR #68)

- [x] `e113e4d1c1a` fix(acp): reintentar lista de modelos de OpenCode cuando `session/new` falla mientras abren providers (#40894)
- [x] `e6eeba1489f` fix(native-chat): enviar imágenes de hasta 20 MB inline a agentes ACP (#41400) — test recortado al caso `host image up to 20 MiB inline`.
- [x] `592a2db4e17` fix(acp): mostrar el mensaje de un form una sola vez (#42571) — **nota**: rompió el test OMP `acp-form-elicitation.test.ts` (Topo-específico, no tocado por el commit); corregido en commit de seguimiento actualizando expectativas q2/q3 a "message-once".
- [x] `4bd58e359c4` fix(antigravity): saltar hook script y python3 fuera de un pane de Topo (#42790) — skip generalizado a todos los eventos con `requiredEnvVar:'TOPO_PANE_KEY'`+`stdinMayStayOpen`; test `it.each` outside-pane rebrandeado.
- [x] `5c661b47f34` fix(antigravity): aceptar texto libre en question cards (#42894) — conflicto AA en test fusionado (efforts + forms); `OTHER_SUFFIXES`+=`_other`.

### Diferido lote 4

- [ ] `dbf655b8a95` no parpadear pantalla de install cuando los chats corren el agy del host (#43507) — depende de `structuredAgentHostAlternativeReady`, definido en upstream por `2b0b04bb3bf` (Enable Antigravity on Windows), aún no portado. Portar tras `2b0b04bb3bf`.
- [ ] `1500ba41539` — divergencia de tipos (`KnownSubagent.reply` vs `replyDigest`; `AcpSubagentUpdate` sin `restart`). Requiere reimplementación.

### Lección de proceso (lote 4)

Un cambio de comportamiento ya commiteado (`592a2db4e17`) puede romper un test **Topo-específico** que el commit upstream no tocaba porque su propio test sí fue actualizado allá. El gate de tractabilidad no lo atrapa (typecheck pasa); solo CI de tests. Al portar un fix de comportamiento, buscar tests Topo-específicos del mismo módulo (`grep` del símbolo/fixture) y actualizarlos.

## Lote 5 — ACP/Antigravity fixes (PR #69, mergeado)

- [x] `a57702055b5` reintentos de salida vacía como fila _retrying_ (#43257) — solo `RETRY_NOTICE`+`providerRetry`; translator pasa `scope` + `failures`.
- [x] `eb87b46e64f` no re-ofrecer "Install Topo's copy" ya instalada (#43937)
- [x] `1b304113c00` desactivar auto-updates de agy en host ACP (#44534) — test de listado de modelos omitido (Topo reporta `modelDiscovery` unavailable en ese path).
- [x] `70a9cc48141` hook PreToolUse silencioso (#44660)
- [ ] `5e8611064eb` respuestas tras llamada en background (#44578) — depende de `AcpChildSessions` / modelo de turnos `open` no portado.

## Lote 6 — Windows + resume (PR pendiente)

- [x] `7923959bffd` retener readiness del worker agy mientras firma en silencio (#44625) — ruta del harness de tests ajustada a `topo-runtime-tests/`.
- [x] `2b0b04bb3bf` Enable Antigravity Chat on Windows (#41021) — conflictos resueltos conservando HEAD donde Topo ya era más nuevo (pins 1.5.0, `disabledTools` en toda plataforma, scrub de #44534); sign-in adopta `antigravity-sign-in-server.ts` upstream.
- [x] `dbf655b8a95` no parpadear la pantalla de install con el agy del host (#43507) — desbloqueado por `2b0b04bb3bf`.
- [x] `b1fe34dc050` chats de Antigravity en scope Workspace de /resume (#44484)
- [x] `6c104c15b27` reanudar con solo el `--model` resuelto (#43154) — helper extraído a `antigravity-resume-model-args.ts` por `max-lines`.
- [~] `d816232198a` skills de agy en el slash picker (#42572) — ya presente en Topo (cherry-pick vacío).
- [~] `1a905441783` retirar tests de bajo valor (#41708) — omitido: solo borra tests y Topo divergió.

## Lote 7 — identidad de cliente + fixes (PR pendiente)

- [x] `6d2e6337b9f` descartar solo el token del tipo de cuenta fallido (#42896)
- [x] `7a36f95b5e5` ofrecer todos los modelos en el chat gestionado (#42950) — `acp-client-info.ts` nuevo (`TOPO_ACP_CLIENT_INFO`, `topo-chat-naming`); `clientCapabilities` de Topo conservado (sin `withAcpUrlElicitation`).
- [x] `e71aed39a4f` leer el secreto del keyring en KDE (#48267) — tests upstream en `native-linux-credentials-kde.test.ts` (Topo conserva su suite).
- [x] `97fbb71adfe` /goal de agy abre el composer de Goal (#50006) — `builtinCommands` recibe filas reportadas; sin `acpSessionSlashCommand`.
- [x] `9479ff6a2ed` pin del ACP server 1.5.2 (#46101)
- [x] `3b890790608` Claude/GPT-OSS en chats con cuenta Google sobre 1.5.2 (#47329) — test de client-info ajustado (servidor gestionado → `zed`).

### Diferido lote 7

- [ ] `18673a8c62c` cola de clics de cuentas agy — `AntigravityAccountsSection.tsx` divergió (hooks/componentes ausentes).
- [ ] `5814dd7c194`, `b29a96ec506` compactación OpenCode/contexto — falta `compactionUpdate` en el dialecto.
- [ ] `9559e16dfa0` guardar cuentas con sello host-key — Topo sin `describeSealing` y store síncrono.
- [ ] `d16e7bbbc23` prompts largos de Windows a archivo — terminal input divergió (guards/hold).
- [ ] `fa46d929cef`, `2659050391c` identidad fija en toda conexión agy — catálogo de modelos/at-rest commands reescritos upstream.
- [ ] `ab8eb0820b5` asserts de rutas Windows (solo tests, divergidos).
- [ ] i18n ko/tr/ru (`23d883b58d5`, `a698b946ee5`, `df922e49725`, `82e2f3b912a`) — conflictos en locales; portar con merge JSON dedicado.

## Lote 8 — reimplementaciones (PR #72, PR único)

- [x] `fa46d929cef` + `2659050391c` identidad fija de cliente — servidor gestionado `zed`, agy del host `topo`; también en listado de modelos/comandos y probe.
- [x] `9559e16dfa0` cuentas con sello host-key — `SecretStore.describeSealing` (Electron + topod).
- [x] `5814dd7c194` /compact fallido de OpenCode → fallo (`compactionUpdate` en dialecto).
- [x] `b29a96ec506` refrescar uso de contexto tras /compact (OMP `compactedContextTokens`).
- [x] `55286559216` /compact en el agy del host (`compactionUsageIsStale`); el servidor gestionado sigue sin compaction.
- [x] `d840256c353` `AppData\Local\agy\bin` en Windows.
- [x] `b342cee0ff0` turnos de terminal cortados por cuota → fallo.
- [x] `e6ef6335f31` workers con modelo nivelado conservan el nivel (`ANTIGRAVITY_LEVEL_SUFFIX` en el catálogo compartido).
- [~] i18n ko/tr/ru — no aplica (cadenas de pantallas ausentes en Topo).
- [~] `dfab9813978` _meta en capas — no aplica: Topo no tiene instrucciones permanentes en el handshake.

### Bloqueado por las reescrituras de arquitectura de upstream

La mayoría del backlog restante (~110 commits) toca archivos que upstream creó en sus reescrituras
grandes y que Topo no tiene: `antigravity-chat-route` (`ae0e8f73bc5`, Install entrega el agy real),
`antigravity-chat-credential` (`e40c797c53c`), `antigravity-executor-error` (`d19c18ea08d`, chats con
API key sobre agy), `antigravity-model-listing` (`9b18f84bc6e`), `acp-reply-notice-failure`
(`98f9479155c`), `configured-proxy-child-env` (`0144e5735d3`), `antigravity-generation-stream`
(`19b930e8d87`), y sobre todo `d7811d7b57f` (todo chat sobre agy, 121 archivos). Upstream terminó
retirando el servidor ACP gestionado; Topo lo conserva. Portarlos exige decidir primero si Topo adopta
esa arquitectura.

## Lote 9 — sincronización del estado final de upstream (PR #73)

En vez de cherry-picks (94 de 105 commits pedían resolución manual), se copia el estado actual de
los módulos Antigravity de upstream, rebrandeado y con imports remapeados a las rutas de Topo.

- [x] Lote 1 de archivos (138) y lote 2 (142, incluye 70 módulos auxiliares nuevos), sin imports rotos.
- [x] Imports con alias `@/` remapeados (`lib/utils`, `hooks/use-now`, `lib/web-client-location`, …).
- [x] Se sincronizan los módulos independientes del servidor gestionado: hook listener
      (transcripts asíncronos, child work, eventos), diálogos ACP, compactación, credenciales
      nativas, helpers de transcript y redacción de capacidades.
- [~] Topo conserva su servidor ACP gestionado, así que el clúster de sign-in de upstream (era agy:
  `antigravity-chat-sign-in`, `-sign-in-url`, `-sign-in-failure`, `-chat-account`,
  `components/provider-accounts/*`), los scanners de ai-vault y los módulos de cuentas en
  mobile se quedan en la versión de Topo.
- [~] Podados ~125 módulos de upstream sin consumidores en Topo (cuentas agy, swarm/subagentes,
  API key de chat, aprobaciones de workers, text tasks, relay móvil…) y los tests de upstream
  que describen comportamiento que Topo aún no tiene. Lista en `excluded.txt` del lote.
- [ ] Portarlos exige primero adoptar la arquitectura agy-only (sin servidor gestionado).
- [ ] CI verde y merge.

## Lote 10 — chats solo sobre agy (upstream `d7811d7b57f`)

Se adopta la arquitectura de upstream en su estado de `d7811d7b57f` (no el upstream actual, cuya
infraestructura exigiría ~900 módulos ajenos a Antigravity).

- [x] Todo chat de Antigravity corre `agy acp`: la cuenta de Google usa el home de agy; Gemini
      Enterprise, API key o gcloud usan un home propio de Topo. Los chats del servidor anterior
      retoman sobre agy.
- [x] Sign-in en la app con `agy acp --login` y el código pegado; se retiran el servidor ACP
      gestionado, su descarga/actualización y el sign-in propio de Topo.
- [x] Settings: un grupo de Antigravity (método de sign-in, cuentas de agy con Sign in y Add
      account, runtime). Chat: chip del método y tira de sign-in con el código.
- [x] Listado de modelos antes del primer turno, con motivo cuando espera.
- [~] Quedan en la versión de Topo: almacén de credenciales síncrono, hooks nativos de Windows,
  copia gestionada de agy, entrega de instrucciones por ACP, reinicio de chats inactivos tras
  cambiar de cuenta (falta `releaseIdleSession`).
- [x] CI verde y merge (#74).
- [x] Siguiente: commits de Antigravity de upstream posteriores a `d7811d7b57f` (Lote 11).

## Lote 11 — upstream `d7811d7b57f` → `4b75a7e070f` (2026-11-29)

Se corta antes de #51255 (login vencido de agy), que sube las dependencias faltantes de ~80 a ~190.
Excluidos: retiro de Gemini CLI (Topo lo conserva), open-in, memory upkeep, terminal, release,
plugin prompt, AppImage env y el padding del launch card.

- [x] Cambio de cuenta guardada de agy al instante; cada chat se mueve en su siguiente mensaje con
      una nota en el chat.
- [x] Títulos de chat con Antigravity (opt-in), fila del CLI de agy, filas de cuentas de agy como
      las de Claude y Codex.
- [x] Retirados: lectura de uso de Antigravity, agy headless para mensajes de commit y avatares,
      instalación de agy por Topo.
- [~] Fuera del lote por falta de infraestructura: cambio de cuenta desde el teléfono, preguntar o
  mover terminales de agy no vistas al cambiar de cuenta, liberar chats limitados por cuota.
- [x] CI verde y merge (#76).
- [x] Siguiente: desde #51255 (Lote 12).

## Lote 12 — upstream `4b75a7e070f` → `81406091854` (2026-12-02)

Excluidos: relay y agente retenido, historial acotado en reemplazos (43e8b87), política general de
proveedores ocultos o deshabilitados (89dc0c7, 12378da), hold de cuenta por límite de uso, avatares
y bots, i18n de upstream.

- [x] Login vencido de agy en cuentas y refresco del estado de sesión en todos los chats.
- [x] Uso de Antigravity reactivado (carril propio) y agy headless para generación (toolFree).
- [x] Sesiones ACP envenenadas, cursor de reanudación y aviso de agy desactualizado (< 1.5.15).
- [x] Borrado de sesiones Antigravity en ai-vault con testigo; carrusel de imágenes en markdown.
- [~] Fuera del lote: actualizar el CLI de agy desde la app y la comprobación de uso obsoleto
  (#53790).
- [x] CI verde y merge (#79).
- [x] Siguiente: posterior a `81406091854` (Lote 13).

## Lote 13 — upstream `81406091854` → `e0c3a9a22d1` (2026-12-05)

Se corta antes de #57925/#57909, donde las dependencias faltantes suben de ~280 a ~750.
Excluidos: equipos compartidos (13fd109d4b2), layout owner (034dfff56e4, b2d547757a3), vuelta de
Gemini CLI (Topo ya lo tiene), consentimiento de hooks (81fbafab40c, 698d7b45dde), cooldown de
cuentas (f696224dc28) y entrega de tareas a workers en Windows (0e8f899bced).
Verificado en local (typecheck y tests afectados en esta Mac y la Mac mini), no en Actions.

- [x] Subagentes y workers de Swarm de Antigravity en el chat nativo.
- [x] Approve for me (modo auto) con verificación al arrancar.
- [x] Transcripts de agy leídos fuera del event loop; `agent.tool.after` para Antigravity.
- [x] Login de agy: credenciales vencidas, gateways propios, sondas aisladas, verificación de cuenta.
- [x] toolPermission y `--add-dir`, cwd local para WSL UNC, variantes de modelo con dos puntos.
- [x] AI vault: transcripts de Hub, IDE y por chunks; títulos de sesiones agy.
- [x] Proxy del sistema para el uso de agy; permiso de sandbox de Antigravity en orquestación.
- [~] Fuera del lote: servidor ACP compartido entre chats (requiere relay), buzón y preparación de
  agy en la terminal, cambio automático de cuenta, menú de cuentas en Usage, workspace desde
  `conversation_summaries.db`, escritura asíncrona de credenciales.
- [x] Merge (#86).
- [x] Siguiente: posterior a `e0c3a9a22d1` (Lote 14).

## Lote 14 — upstream `e0c3a9a22d1` → `0c8ff2814d0` (2026-12-08)

Solo los commits de Antigravity cuya infraestructura existe en Topo. Verificado en local (esta Mac y
la Mac mini), no en Actions.

- [x] Nombres de cuentas de Antigravity (RPC `accounts.antigravityRename`, CLI y Settings).
- [x] Preparación de la cuenta de agy al lanzar la terminal (etapa spawn-options) con aviso.
- [x] Modelo configurado en listado/catálogo, restauración del modelo al reanudar o cambiar backend.
- [x] Plan estructurado, contexto antepuesto, rechazo de prompt con sign-in, preguntas de agy.
- [x] Lista de tareas con estados skipped/failed (desktop y mobile), filas de herramientas agy, steer sin leer.
- [x] BOM en `settings.json` de agy, testigos de borrado por chunks, PRs Gitea/Azure en WSL.
- [~] Fuera del lote: journal (reconciliación de transcripts, FTS, Continue-in-chat completo),
  slots de copia por chat, steer a media respuesta, `send --interrupt`, retención de mailbox,
  cambio automático de cuenta, uso por cuenta en la barra de estado, bots, session store de agy.
- [x] Merge (#87).
- [x] Siguiente: el resto de upstream requiere journal, relay y session store compartido (re-sync completo).

## Re-sync completo — upstream hasta `0c8ff2814d0` y posteriores (2026-12-08)

Merge de tres vías de los árboles rebrandeados (base = punto de fork, theirs = upstream completo),
incluyendo journal, relay, session store y la reorganización de carpetas. Verificado en local (esta
Mac y la Mac mini vía delegate), no en Actions.

- [x] Conflictos resueltos por archivo según los commits propios de Topo (agy, rebrand, releases, CI),
      incluyendo rutas viejas de archivos que upstream movió.
- [x] Features de Topo reaplicadas en archivos movidos (CLI, updater, secret store, settings, lineage #84/#88).
- [x] Contrato de plugins se queda en `orca` (manifest, `window.orca`, dominios `orca.dev`).
- [x] Updater y APK de mobile apuntan a `brandonhsz/Topoductor`.
- [x] `pnpm tc`, typecheck de mobile, build desktop, suites unitarias (local + Mac mini).
- [x] E2E golden: el fixture de e2e muestra el workspace primario (Topo lo oculta por defecto).
- [x] Gate de code-quality en lotes para no exceder el límite de argv.
- [ ] Pendiente: release nativa mobile 1.0.3 antes del OTA; revisión visual de tokens nuevos.

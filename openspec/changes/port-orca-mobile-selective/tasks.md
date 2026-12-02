# Tasks — Mobile selectivo

> Portar features autocontenidas SIN el sistema de tokens compartido.
> Los commits que traen motion/type/spacing system (p.ej. `a4f4616b5ac`, `a3bd5329a30`) se DEFIEREN.

## 0. Setup

- [ ] Crear rama `brandonhsz/port-orca-mobile-selective`
- [ ] Separar, de cada commit candidato, la parte de feature de la parte de tokens (si vienen mezcladas)

## 1. Navegación de tabs

- [ ] `c59e48f3987` ver la siguiente tab al swipe + cerrar tabs con × (#48596)
- [ ] `2f00d9ee962` swipe del título de sesión para cambiar de tab (#55002)
- [ ] `8466ad5deb2` acciones de la tab abierta en el menú del header (#54156)

## 2. Sesión / chats

- [ ] `d473cbc10b9` renombrar un chat desde el menú de sesión (#54171)
- [ ] `0a52556600e` swipe de filas de workspace para leído/pin + long-press agrupado (#48652)

## 3. Items del agente

- [ ] `add859ccc1a` abrir Items como página en vez de bottom sheet (#54478)
- [ ] `ed665621562` responder "Needs you" desde su fila en Items (#54491)

## 4. Archivos

- [ ] `b8caa3354b4` Copiar ruta en el long-press del file tab (#53925)
- [ ] `abbccdd39bf` adjuntar varias fotos en orden de selección (#53935)

## 5. Robustez

- [ ] `da74eeb8fa6` cancelar un clone de repositorio en progreso (#55146)
- [ ] `dd629b95ed4` historial IDE de agy + quick commands (coordinar con track antigravity) (#44032)

## 6. Cierre

- [ ] Build mobile + `pnpm check:changed` en verde
- [ ] OTA de prueba (hot-updater) antes de publicar

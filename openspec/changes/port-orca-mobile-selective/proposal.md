# Port Orca mobile (selectivo)

## Why

El área con más movimiento en Orca es mobile: ~192 `feat` desde la bifurcación. La mayor parte es un **rediseño sobre un sistema compartido de tipografía/espaciado/motion** que no conviene tragarse entero (acopla todo el app a los tokens de Orca). En cambio, hay un subconjunto de **features de UX autocontenidas** que sí valen y portan limpio.

Topo ya invierte en mobile (OTA, escritorio remoto desde el teléfono), así que estas mejoras encajan. Track **paralelo e independiente** de los demás.

## What Changes

Portar à la carte, **sin** arrastrar el sistema de tokens:

- Navegación de tabs: ver la siguiente tab al hacer swipe y cerrar con ×; swipe del título de sesión para cambiar de tab.
- Acciones de sesión: acciones de la tab abierta en el menú del header; renombrar un chat desde el menú.
- Items del agente: abrir Items como página (no bottom sheet); responder "Needs you" desde su fila.
- Archivos: Copiar ruta en el long-press del file tab; adjuntar varias fotos en orden de selección.
- Robustez: cancelar un clone de repositorio en progreso.

## Impact

- Afecta: app mobile (React Native / Expo).
- Riesgo: **bajo-medio** — features acotadas; evitar los commits que dependen del sistema de tokens compartido (se difieren).
- Dependencia: coordinar con `port-orca-antigravity-catchup` para el historial IDE de agy en mobile (#44032).
- Fuera de alcance: el rediseño con tokens compartidos (motion values, type/spacing system) — se evalúa aparte.
- Gate: `pnpm check:changed` + build mobile + OTA de prueba.

# Design — metodología de port y hallazgos

## Pipeline por commit (validado)

1. `git cherry-pick -x <sha>` desde `orca-upstream/main`.
2. **i18n**: los conflictos de locales son aditivos (ambos lados agregan claves hermanas). Resolver por **unión**: borrar solo las 3 líneas de marcador, conservar ambos lados. Los locales no-inglés ya traen traducción upstream (no requieren rebrand). Validar cada JSON con `JSON.parse`.
3. **Rutas renombradas por el rebrand**: remapear imports a su ubicación en Topo (p.ej. `@/runtime/errors/ipc-error`→`@/lib/ipc-error`, `@/app-shell/chrome/desktop-window-chrome`→`@/lib/desktop-window-chrome`).
4. **Strings de marca**: rebrand "Orca"→"Topo" en los textos nuevos.
5. `pnpm tc:web` (o el proyecto que toque) + hooks de pre-commit; `--amend` con los arreglos.
6. Marcar la tarea en OpenSpec con el commit resultante.

## Hallazgo clave: divergencia estructural, no solo de marca

El cherry-pick es **mecánico** cuando la única divergencia son renombres de ruta (caso `ef26fd8ea3c`, portado y verde).

Deja de ser mecánico cuando upstream **reestructuró directorios y símbolos** después del fork. El directorio del editor es el peor caso:

- Archivos movidos a subdirs upstream (`editor/panel/`, `editor/header/`, `editor/view-mode/`, `editor/loading/`) que Topo mantiene planos.
- Renombres de función (`canUseChangesModeForFile` → `canToggleChangesModeForFile`).
- Esquema de claves i18n distinto: Topo usa nombres semánticos (`keybindings.title.editorMarkdownPreview`), upstream usa hashes (`keybindings.title.e25a3e5f9a`).

En esas áreas el cherry-pick es un merge semántico ≈ reimplementación. Conviene tratar el commit upstream como **referencia** y reimplementar sobre la estructura de Topo, no cherry-pickear.

## Estrategia revisada

- **Cherry-pick directo**: commits en áreas con poca divergencia estructural.
- **Reimplementar desde referencia**: áreas reestructuradas (editor).
- Evaluar divergencia **por área** antes de atacar su subtrack, no commit por commit a ciegas.
- Los commits del editor con reestructuración profunda se **despriorizan** (bajo valor relativo: git blame, toggle de vista, Reload from Disk son nice-to-have).

import { newestReleaseWith, type Catalog } from './release-catalog'

const INSTALLERS = [
  { name: 'topo-macos-arm64.dmg', label: 'macOS · Apple Silicon', os: 'mac' },
  { name: 'topo-macos-x64.dmg', label: 'macOS · Intel', os: 'mac' },
  { name: 'topo-windows-setup.exe', label: 'Windows · x64', os: 'windows' },
  { name: 'topo-windows-setup-arm64.exe', label: 'Windows · ARM64', os: 'windows' }
] as const

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) { return `${(bytes / (1024 * 1024)).toFixed(1)} MB` }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function fileHref(version: string, name: string): string {
  return `/downloads/${encodeURIComponent(version)}/${encodeURIComponent(name)}`
}

function installerButtons(catalog: Catalog): string {
  return INSTALLERS.flatMap((installer) => {
    const release = newestReleaseWith(catalog, installer.name)
    const file = release?.files.find((entry) => entry.name === installer.name)
    if (!release || !file) { return [] }
    return [
      `<a class="installer" data-os="${installer.os}" href="${fileHref(release.version, file.name)}">` +
        `<strong>${escapeHtml(installer.label)}</strong>` +
        `<span>${escapeHtml(release.version)} · ${formatSize(file.size)}</span></a>`
    ]
  }).join('\n')
}

function releaseSections(catalog: Catalog): string {
  return catalog.releases
    .map((release, index) => {
      const rows = release.files
        .map((file) => `<li><a href="${fileHref(release.version, file.name)}">${escapeHtml(file.name)}</a><span>${formatSize(file.size)}</span></li>`)
        .join('\n')
      const date = release.uploadedAt.slice(0, 10)
      return `<details${index === 0 ? ' open' : ''}><summary>${escapeHtml(release.version)} <span>${escapeHtml(date)}</span></summary><ul>${rows}</ul></details>`
    })
    .join('\n')
}

export function renderDownloadPage(catalog: Catalog): string {
  const empty = catalog.releases.length === 0
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Descargar Topo</title>
<style>
:root { color-scheme: light dark; --fg: #18181b; --muted: #71717a; --line: #e4e4e7; --card: #fafafa; --accent: #18181b; --on-accent: #fafafa; }
@media (prefers-color-scheme: dark) { :root { --fg: #fafafa; --muted: #a1a1aa; --line: #27272a; --card: #18181b; --accent: #fafafa; --on-accent: #18181b; } }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: var(--fg); background: Canvas; }
main { max-width: 720px; margin: 0 auto; padding: 48px 20px; }
h1 { font-size: 24px; margin: 0 0 4px; }
h2 { font-size: 16px; margin: 40px 0 12px; }
p { color: var(--muted); margin: 0; }
.installers { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; margin-top: 24px; }
.installer { display: flex; flex-direction: column; gap: 2px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); color: inherit; text-decoration: none; }
.installer span { color: var(--muted); font-size: 12px; }
.installer.suggested { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.installer.suggested span { color: inherit; opacity: .75; }
details { border-top: 1px solid var(--line); padding: 10px 0; }
summary { cursor: pointer; font-weight: 600; }
summary span, li span { color: var(--muted); font-weight: 400; font-size: 12px; margin-left: 8px; }
ul { list-style: none; padding: 0; margin: 8px 0 0; }
li { display: flex; justify-content: space-between; padding: 3px 0; }
a { color: inherit; }
.note { margin-top: 24px; font-size: 12px; }
code { font-size: 12px; }
</style>
</head>
<body>
<main>
<h1>Descargar Topo</h1>
<p>${empty ? 'Todavía no hay versiones publicadas.' : 'Instaladores de las últimas versiones.'}</p>
<div class="installers">
${installerButtons(catalog)}
</div>
<p class="note">Las compilaciones aún no están firmadas. En macOS, abre la app con clic derecho → Abrir, o ejecuta <code>xattr -dr com.apple.quarantine /Applications/Topo.app</code>. En Windows, SmartScreen pide «Más información» → «Ejecutar de todas formas».</p>
${empty ? '' : `<h2>Versiones</h2>\n${releaseSections(catalog)}`}
</main>
<script>
const os = /Windows/i.test(navigator.userAgent) ? 'windows' : /Mac/i.test(navigator.userAgent) ? 'mac' : ''
const first = os && document.querySelector('.installer[data-os="' + os + '"]')
if (first) first.classList.add('suggested')
</script>
</body>
</html>
`
}

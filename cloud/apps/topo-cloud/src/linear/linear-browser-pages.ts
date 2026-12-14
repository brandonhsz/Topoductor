// The few plain pages a Linear browser trip ends on, served by its route handlers.

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!
  )

export function linearPage(
  title: string,
  message: string,
  action?: { label: string; href: string },
  status = 200
): Response {
  const button = action
    ? `<p><a class="button" href="${escapeHtml(action.href)}">${escapeHtml(action.label)}</a></p>`
    : ''
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark;--bg:#fafafa;--fg:#18181b;--muted:#52525b;--accent:#18181b;--on-accent:#fafafa}
@media (prefers-color-scheme:dark){:root{--bg:#09090b;--fg:#fafafa;--muted:#a1a1aa;--accent:#fafafa;--on-accent:#09090b}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);
font:15px/1.5 system-ui,-apple-system,sans-serif;padding:0 16px}
main{max-width:420px}h1{font-size:20px;margin:0 0 8px}p{color:var(--muted);margin:0 0 16px}
.button{display:inline-block;background:var(--accent);color:var(--on-accent);padding:8px 16px;
border-radius:8px;text-decoration:none;font-weight:500}
</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${button}</main></body></html>`
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
  })
}

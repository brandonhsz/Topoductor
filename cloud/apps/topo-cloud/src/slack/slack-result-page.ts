// The small page a browser lands on after a Slack trip (install, sign-in) that has no app to go back to.
const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

export function slackResultPage(
  title: string,
  body: string,
  status = 200,
  link?: { href: string; label: string }
): Response {
  const action = link ? `<p><a href="${escape(link.href)}">${escape(link.label)}</a></p>` : ''
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 16px}</style>
</head><body><h1>${escape(title)}</h1><p>${escape(body)}</p>${action}</body></html>`
  return new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
  })
}

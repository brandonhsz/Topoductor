# release-downloads

Cloudflare Worker (R2 only) behind `https://get.topolabs.app/`. Release jobs upload
every release file here; publishing keeps only the newest `KEEP_RELEASES` (3) versions and deletes the rest.

- `GET /downloads/` page with the installers; `GET /downloads/index.json` the release list.
- `GET|HEAD /downloads/vX.Y.Z/<file>` the file (ranges supported); `/downloads/latest/<file>` redirects to the newest release that has it.
- Upload (`Authorization: Bearer $UPLOAD_TOKEN`), R2 multipart because installers exceed the Worker body limit:
  `POST /downloads/_upload/vX.Y.Z/<file>` → `{uploadId}`, `PUT …?uploadId&partNumber`, `POST …?uploadId` `{parts}`, `DELETE …?uploadId`.
- `POST /downloads/_publish` rebuilds `index.json` from the bucket and prunes old releases.

Client: `config/scripts/release/publication/upload-release-downloads.mjs` (release-on-main, release-windows, release-local).

## Domain

`topolabs.app` DNS is on Vercel, so the Vercel project `topoductor-downloads` (`site/`, owns
`get.topolabs.app`) proxies the page and redirects file downloads to the Worker, keeping the
installers' bandwidth off Vercel. `topoductor.topolabs.app` 308-redirects to `get.topolabs.app`. Deploy it with `cd site && vercel deploy --prod --yes`.

```sh
pnpm test && pnpm typecheck
wrangler r2 bucket create topo-release-downloads
wrangler secret put UPLOAD_TOKEN      # also the repo secret TOPO_DOWNLOADS_UPLOAD_TOKEN
wrangler deploy
```

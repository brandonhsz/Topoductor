# artifact-store

Cloudflare Worker (R2 only) that keeps the `topo-copy` files of Claude Code artifacts and serves
them through short-lived signed URLs, so any Topo client can load them in an iframe.

- Auth: `Authorization: Bearer <relay JWT>` (ES256, `sub` + `prof`), verified like `relay-edge`.
  Files live under `sha256(sub + '\0' + prof)` so owners never see each other's copies.
- `PUT /v1/claude-artifacts/:artifactId/versions/:versionId/files/*path` → `201 {path, byteSize}` (64 MiB per version).
- `POST …/versions/:versionId/inherit` `{fromVersionId}` → `200 {copied}`.
- `POST …/versions/:versionId/view` `{entryPath}` → `200 {contentUrl, expiresAt}` (15 min HMAC token).
- `GET /v/:token/*path` (no auth), `DELETE …/versions/:versionId`, `DELETE /v1/claude-artifacts/:artifactId`, `GET /__health`.

```sh
pnpm test        # vitest, in-memory R2
pnpm typecheck
pnpm dev         # wrangler dev; put RELAY_JWKS and VIEW_SIGNING_KEY in .dev.vars
```

Deploy for a solo relay: see `wrangler.solo.example.jsonc`.

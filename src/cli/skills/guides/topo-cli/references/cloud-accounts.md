# Cloud Accounts

Terminals, agents and workers Topo opens in a project get the Vercel and Cloudflare tokens of
that project's cloud profile (`VERCEL_TOKEN`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`),
so `vercel` and `wrangler` act as the right account without logging in or out:

```text
TOPO cloud-account
TOPO cloud-account "<profile>"
TOPO cloud-account --unpin
```

- With no profile it prints which profile applies, why, and the env new terminals get (tokens
  masked). Check it before a deploy.
- Pin or switch a profile only when the owner asks. Terminals already open keep their env.
- Never print or echo the tokens; they live in the owner's keychain.

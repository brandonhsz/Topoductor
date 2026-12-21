# Database standby

Keeps Topo Cloud (`apps/topo-cloud`) running when Turso does not. Turso stays the database; this
service on Fly holds a live copy, serves from it during an outage, and gives the changes back.

| Moment | What happens |
| --- | --- |
| Normal | `topo-cloud` uses Turso directly. Triggers in Turso log each changed row and this service copies them every 2 seconds. If this service is down, nothing else notices. |
| Turso fails | The request that failed reports it. This service probes Turso itself (a read and a write) and takes over only if it fails here too. The same request is then answered from the copy. |
| Turso returns | After 5 minutes without a miss, changes go back to Turso, callers pause for the last batch, and Turso serves again. |

It refuses to take over without a complete copy, or with one more than 10 minutes behind when Turso
went down. Writes Turso accepted in the last seconds before an outage are missing until it returns,
then merged; if the same row also changed here, this copy's version wins.

It covers `topo-cloud` only. The push gateway (`apps/push`) has its own Turso database.

## Set up

Turso must be answering: the first copy is read from it.

```sh
fly apps create topo-cloud-standby
fly secrets set --stage -a topo-cloud-standby TURSO_DATABASE_URL=... TURSO_AUTH_TOKEN=... \
  TOPO_DATABASE_STANDBY_SECRET="$(openssl rand -hex 32)"
pnpm solo:deploy
curl https://topo-cloud-standby.fly.dev/health    # ok: true once the copy is complete
```

Then set `TOPO_DATABASE_STANDBY_URL` and the same `TOPO_DATABASE_STANDBY_SECRET` on Vercel and
redeploy. `/health` answers 503 when the copy could not take over, so point an uptime monitor at it.

## Drill

```sh
curl -X POST "$URL/v1/pin" -H "authorization: Bearer $SECRET" -H 'content-type: application/json' \
  -d '{"pinned":true}'     # serve from Fly; {"pinned":false} hands back 5 minutes later
```

## Migrations

`pnpm db:migrate` in `apps/topo-cloud` refuses to run while this service is serving. After a
migration it takes a fresh full copy.

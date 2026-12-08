# FTW research uploads

This Worker receives research episodes at `research.ftw.energy`. A box sends
them only after its owner says yes; sharing is off by default.

## What it stores

One episode is one day of one household from local midnight: 15-minute
load, solar, prices, forecasts, the box's plans, what the meters saw and a
coarse outline of the site. A box sends each day once, so consecutive days
of one id join into longer windows. The contract is
[`contract/research-episode-v1.schema.json`](../contract/research-episode-v1.schema.json),
copied byte for byte from Core. The Worker checks every upload against that
copy and serves it at `/schema/research-episode-v1.schema.json`.

Each episode becomes one R2 object in the bucket `ftw-research-episodes`:

```
v1/<research_id>/<episode_id>.json.gz
```

The object holds that episode's JSON, gzip compressed, with `start_ms` and
`schema_version` as custom metadata. An episode sent again replaces the old
copy.

`research_id` is the first 16 bytes of SHA-256 over the box's 32-byte
research key, in hex. The box sends the key as `Authorization: Bearer <64
hex>`. The Worker uses it to compute the id and never stores it. Only the
key's holder can add episodes under that id, or delete them through the
Worker.

## What it refuses

| Status | When |
|---|---|
| 401 | No bearer key, or not 64 lowercase hex digits. |
| 415 | Not `Content-Type: application/json` with `Content-Encoding: gzip`. |
| 413 | Over 256 KiB as sent, or over 4 MiB once expanded. |
| 400 | Not gzip, not JSON, outside the schema, a forbidden key, an `episode_id` that does not start with `ftw-` and the first 8 hex of the id, or one episode twice. |
| 403 | A `research_id` that the key does not stand for. |
| 404 | Any other method or path. |

Forbidden keys are refused at any depth, whatever their case. The list is
`FORBIDDEN_KEYS` in [`src/checks.ts`](src/checks.ts). The schema already
closes every object, so the list matters only if a later schema opens one.

Errors come back as `{"error": "<short reason>"}`.

The Worker writes no invocation logs or traces, and logs no address, header
or body. On an unexpected error it logs only the error's kind.

## Deletion

Boxes from the change of 8 December 2026 on no longer delete what they sent
when the owner stops sharing (Fredrik). Such a box stops sending and forgets
its key, so a later yes starts a new id. The days already sent stay. While a
box shares, the app shows its research id, and the stop confirm asks the
owner to note it. The box tells the app which rule applies with
`stop_deletes` in `GET /api/research/share`.

Older boxes, and boxes that began sharing before that change, keep the old
promise. When the owner turns sharing off, such a box sends `DELETE /v1`
with the same key. The Worker deletes every object under
`v1/<research_id>/` and replies `{"deleted": n}`. A second call finds
nothing and replies `{"deleted": 0}`. The box then forgets the key. The
route stays for these boxes.

### On request

An owner asks for deletion by emailing the research id to
support@sourceful.energy. Sourceful then deletes every object under
`v1/<research_id>/` in the bucket `ftw-research-episodes` (EU jurisdiction)
by hand, signed in to the Sourceful Cloudflare account. Check first that the
id is exactly 32 lowercase hex digits. Keep the closing `/` in the prefix,
so the command matches that id and no other.

```sh
ID=<research_id>
cf r2 objects list --bucket-name ftw-research-episodes --cf-r2-jurisdiction eu --prefix "v1/$ID/"
cf r2 objects bulk-delete --bucket-name ftw-research-episodes --cf-r2-jurisdiction eu --prefix "v1/$ID/"
cf r2 objects list --bucket-name ftw-research-episodes --cf-r2-jurisdiction eu --prefix "v1/$ID/"
```

The first list shows what goes. A large delete may finish in the
background, so list again until nothing is left, then tell the owner.

## Deploy once

From the repository root, signed in to the Sourceful Cloudflare account:

```sh
npx wrangler r2 bucket create ftw-research-episodes --jurisdiction eu
npm run test:research
npx wrangler deploy --config research/wrangler.jsonc
```

The deploy attaches `research.ftw.energy` as a custom domain, which needs the
`ftw.energy` zone in the same account. `workers_dev` is off, so the Worker
has no other address. Check it with:

```sh
curl https://research.ftw.energy/
```

## Test

```sh
npm run test:research
npm run check:research
```

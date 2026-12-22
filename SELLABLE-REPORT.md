# Sports feed — sellable report (22 Dec 2026)

Simple truth first: the data engine is strong, but it could never sell.
The release gate demanded perfect worldwide coverage. That is impossible.
The paid API would answer 503 forever. I fixed that. Now it sells only
verified data, and gaps stay visible. Nothing is guessed.

## What was broken

1. **Impossible sales gate.** `CATALOG_WORLDWIDE=1` was on in Docker and
   Render. The audit on 22 Dec: 18 seasons, 8,569 fixtures, 37,764 exact
   airings, 35,573 priced — but also 37,680 missing airtimes, 14,672
   missing exact airings, 4,397 missing markets. Gate result: "Sales are
   blocked." The refresh job also refused to publish any snapshot.
2. **Wrong pricing in docs.** Freemium RapidAPI ($0 Basic) and Apify
   $4/1,000 with a free sample. That breaks Mehdi's rule: no free tier,
   no free sample.
3. **Apify checklist incomplete.** No output schema, no store README,
   monetization not set. Actor exists private (smart_tools, build 0.1.4).
4. **Cloudflare deploy email.** Run 21 Dec 23:15 UTC failed in 14m42s.
   Cause: release gate sampled a finished MLS fixture and demanded a
   301 legacy redirect. The Worker correctly answered 404 for a retired
   matchup. The gate blocked a good deploy. Later runs succeeded.
   Second bug: legacy IDs with capital letters (MLS-MAT-...) did not
   resolve when lowercased.
5. **No hosted API yet.** RapidAPI and Apify both need the catalog API
   running on a public HTTPS host. Render blueprint exists but is not
   deployed. This is the one real blocker left, and it costs money
   (Render Starter + disk), so Mehdi must approve it.

## What I fixed (committed locally, NOT pushed)

whoseiptv commit `5df29e5`:
- `scripts/serve-season-catalog.mjs` — verified-only serving is now the
  sellable default: exact listings only, stale/expired filtered, honest
  status fields. Complete-coverage gate is opt-in
  (`CATALOG_REQUIRE_COMPLETE=1` / `CATALOG_WORLDWIDE=1`).
- `scripts/catalog/release.mjs` — new `verifySellable` gate: valid
  snapshot + current seasons + fixtures. Coverage gaps reported, not
  hidden, not guessed.
- `scripts/catalog/refresh.mjs` — 3-hour refresh now promotes
  verified-only snapshots; strict gate only when opted in.
- `Dockerfile`, `render.yaml` — worldwide gate off by default.
- `docs/season-catalog.md` — paid pricing only (below).
- `scripts/verify-marketplace-launch.mjs` + tests — BASIC/PRO/ULTRA
  quotas 1,000 / 10,000 / 100,000.
- `marketplaces/apify/.actor/output_schema.json` — new output schema.
- `marketplaces/apify/.actor/actor.json` — title, description,
  categories, output schema reference.
- `marketplaces/apify/README.md` — store page text with pricing and
  accuracy promise.
- `marketplaces/apify/actor.mjs` + input schema — `maxRecords`
  default 1,000 (the $5 sample run).
- `marketplaces/rapidapi.openapi.yaml` — accuracy rules and prices in
  the description, 401/503 responses. Endpoints already matched the
  real server: `/v1/fixtures`, `/v1/fixtures/{id}`, `/v1/competitions`,
  `/v1/organizations`, `/v1/coverage`.

whoplaysnow commit `78f4a2e`:
- `scripts/release-gate.ts` — legacy redirect check only samples
  fixtures still on the schedule (same 3-hour window as the Worker).
- `scripts/build-static.ts` — lowercase legacy ID alias in packs.

## Test results

- whoseiptv: **162/162 pass** (`npm test`).
- whoplaysnow: **189/189 pass** (`npm test`).
- Live feed fresh: generated 22 Dec 16:42 UTC, valid until 23 Dec
  04:42 UTC, refresh every 3 hours, all recent workflow runs green.
- Docker build not tested here (no Docker on this machine). Actor
  Dockerfile is simple and the private build 0.1.4 already succeeded
  on Apify.

## Prices to set (exact)

**Apify — pay per result**
- Event: `apify-default-dataset-item` (primary event)
- Price: **$0.005 per record = $5 per 1,000**
- **$5 minimum charge per run** if the console offers a minimum;
  otherwise the 1,000-record default cap makes the sample a $5 run.
- No free sample. Sample = paid run, `maxRecords=1000`.

**RapidAPI — paid listing, no free tier**
- BASIC **$19/mo — 1,000 requests**
- PRO **$49/mo — 10,000 requests**
- ULTRA **$149/mo — 100,000 requests**
- Hard limit on Requests for each plan. Overage $0.005/request if
  enabled. All plans return the same verified fields; only quota
  differs. Do not promise per-plan country/league limits — the API
  does not enforce them.

## Exact console steps for parent (browser)

Order matters. API host first, then marketplaces.

1. **Push both commits** to GitHub (parent/Mehdi decision — I did not
   push). Apify builds from GitHub `main`, so the new output schema
   and README only appear after push + new build.
2. **Deploy API host** (needs Mehdi's money approval): Render
   blueprint `whoseiptv-sports-api` from the repo, or any always-on
   Docker host. Set `RAPIDAPI_PROXY_SECRET` after creating the
   RapidAPI listing. Note the public HTTPS origin and `CATALOG_TOKEN`.
3. **Apify console** (account smart_tools, actor "WhoseIPTV sports
   schedules and broadcast data"): set env `CATALOG_API_URL` = API
   origin, `CATALOG_TOKEN` = secret. Build latest from GitHub. Run
   once with `dataset=fixtures, competition=premier-league,
   country=GB, broadcastsOnly=true, maxRecords=1000` and confirm
   rows + EXPORT_SUMMARY. Publishing tab: pay per event, primary
   event `apify-default-dataset-item`, $0.005/record, $5 minimum if
   offered. Check output schema shows. Then publish.
4. **RapidAPI**: create API, import
   `marketplaces/rapidapi.openapi.yaml`, base URL = API origin, copy
   proxy secret into host env `RAPIDAPI_PROXY_SECRET`. Create the
   three paid plans above, no free plan. Test with a paid test
   subscription.
5. **Verify**: set env from docs and run
   `npm run catalog:verify-launch` (BASIC/PRO/ULTRA keys + capped
   Apify run) before announcing sales.

## Autonomous year-round

- Events feed: refresh every 3 hours, 80% source-success rule, stale
  feed expires after 12 hours, last-known-good kept on failure.
- Season times: sync hourly. Catalog: refresh every 3 hours in the
  container, atomic promote, failed refresh keeps last snapshot until
  its evidence expiry, then API answers 503 — stale data is never
  sold as current.
- Sales-readiness audit runs twice a day and reports coverage.
- **Season rollover is NOT automatic.** Sources name 2026/27 seasons
  and F1 2026. Before Aug 2027 someone must add the new season
  sources. Until then the catalog honestly goes stale and stops
  selling instead of lying. Put a calendar reminder for June 2027.
- Alerts: GitHub emails on workflow failure (that is the email Mehdi
  saw). Add host uptime alert on `/livez` after deploying.

## Risks — read before selling

- **Data rights.** Schedule/broadcaster data comes from TheSportsDB
  free API and official pages. Technical access is not a resale
  licence. Confirm TheSportsDB commercial/redistribution terms (paid
  API tier) before charging buyers. Same for team/competition logos:
  licence per artwork is not proven. This is the biggest legal risk.
- **Coverage honesty.** Sell "verified listings for covered seasons
  and markets", never "all matches, all countries". The coverage
  endpoint is the contract.
- **Prices/airtimes change.** Records carry source, verifiedAt and
  validUntil. Buyers must respect expiry; say so in both listings.
- **Hosting cost.** Render Starter + 1 GB disk is paid. No host =
  no RapidAPI, no Apify runs.

## Free hosting implemented (22 Dec 2026, local commit, not pushed/deployed)

Mehdi chose free host first. Implemented Cloudflare Worker + KV:

- GitHub Actions (`.github/workflows/deploy-catalog-cloudflare.yml`, every
  3 hours + manual + worker-code pushes) builds the catalog, refuses
  non-sellable snapshots, uploads KV bundle, deploys Worker, sets secrets,
  smoke-tests `/livez` + `/healthz` + `/v1/coverage`.
- Snapshot measured 22 Dec: 7.46 MB raw, 5.18 MB compact, 229 KB gzip.
  Bundle: 19 KV keys, 4.90 MB total; meta 164 KB, largest chunk 550 KB.
  KV value limit is 25 MB, so size fits easily — the real limits are
  Workers free CPU (10 ms/request) and KV writes (1,000/day), which is
  why the snapshot is chunked by competition instead of one big value or
  one value per fixture. Refresh uses ~152 KV writes/day.
- Worker (`deploy/cloudflare/worker.mjs`) reuses the same route/auth code
  as the Node server (refactored to a Web-standard handler), exact
  listings only, RapidAPI proxy-secret + CATALOG_TOKEN auth, loads only
  in-scope chunks, caches per isolate, stale/expired/missing snapshot
  answers 503. Simulated against the real bundle: all endpoints 200,
  coverage total 17, Premier League GB broadcastsOnly returns exact rows.
- Tests: 165/165 pass (3 new Worker/bundle tests with mock KV).

Free-tier capacity vs RapidAPI quotas: Workers free = 100,000
requests/day per account (shared with whoplaysnow), KV = 100,000
reads/day, 1,000 writes/day. ULTRA quota is 100,000 requests/month
(~3,300/day evenly), so free tier covers many paying customers. Risk is
a same-day burst over 100,000 requests (error 1027 until midnight UTC);
fix then is Workers Paid ($5/mo) — only pay when revenue proves it.
Single-fixture lookups and unfiltered lists load all chunks (cached in
warm isolates); filtered list requests load 1-2 chunks. Cold-isolate CPU
on the largest chunk is the main technical risk to watch in Cloudflare
analytics after launch.

Alternatives compared:
- Oracle Always Free VM: real always-on server, runs the Node host as-is.
  Loses on signup friction (card, capacity shortages, account reclamation
  risk) and ops burden (patching, TLS, monitoring) for a solo seller.
- Koyeb: free instance closed to new signups Feb 2026; new users need
  paid Pro. Not free anymore.
- Deno Deploy: 1M requests/month free, but service sunsets April 2027
  and full quota needs card verification. Dead end for a year-round API.
- Render free: sleeps after 15 min idle, ~1 min wake, ephemeral disk.
  Paid buyers hitting a sleeping API = refunds. Only good for demos.
- Cloudflare wins: Mehdi already uses it, no card, no sleep, global edge,
  and the chunked design fits free limits with big headroom.

Exact go-live steps for parent/Mehdi:
1. Push this commit to GitHub.
2. Cloudflare dashboard: create KV namespace (note ID); create API token
   with Workers Scripts edit + Workers KV Storage edit.
3. GitHub secrets: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID,
   CATALOG_TOKEN (long random), RAPIDAPI_PROXY_SECRET (placeholder until
   RapidAPI listing exists). GitHub variable: CLOUDFLARE_KV_NAMESPACE_ID.
4. Run workflow "Publish catalog to Cloudflare (free tier)" manually.
   Note Worker origin, set GitHub variable CATALOG_PUBLIC_URL, re-run.
5. RapidAPI: import OpenAPI, base URL = Worker origin, copy real proxy
   secret into GitHub secret RAPIDAPI_PROXY_SECRET, re-run workflow,
   create BASIC $19 / PRO $49 / ULTRA $149 paid plans, no free tier.
6. Apify: Actor env CATALOG_API_URL = Worker origin, CATALOG_TOKEN =
   same secret; build, test run, set pay-per-result $0.005/record,
   publish.
7. Run `npm run catalog:verify-launch` before announcing sales.

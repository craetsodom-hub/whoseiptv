# Sports season catalog

The catalog includes fixtures for the 2026/27 Premier League season and published sessions for the 2026 Formula 1 season. It carries the Premier League club roster and badges, competition and organizer logos, UK broadcast announcements and published channel airtimes, and UK day-pass and monthly streaming offers. The football calendar applies published fixture amendments and verifies historical kickoffs against completed results. The racing catalog includes verified UK and US session airings where the broadcaster has published an exact listing. It retains season rights information for other markets. US pricing includes the standard monthly plan and free live practice for fixtures with a verified US airing.

The 2026/27 NHL regular season includes all 32 clubs. Each game is checked against both clubs’ schedules. National TV and streaming listings carry a broadcast country. Canadian games listed on Prime include monthly and annual prices when current membership and game coverage can both be verified. Filter the NHL by either US or CA using `leagueCountry`.

The catalog includes the complete 2026/27 LaLiga, Bundesliga, Serie A and Ligue 1 regular-season schedules, the 2026 NFL regular season, and the 2027 MLB regular season. It imports published qualifiers, league-phase matches and subsequent draws for the Champions League, Europa League and Conference League. Each European cup’s expected total includes knockout fixtures whose participants may still be undecided.

MLS includes all 510 regular-season games and published playoff fixtures. A conditional series decider has a provisional start until both clubs have won a game. US, Canadian, British and Australian Apple TV listings carry the standard monthly renewal price when verified.

LaLiga listings include verified US and French viewing plans. Australian listings use the broadcaster’s published schedule for airtimes and include the required base subscription in the price. US NFL listings can depend on the local station. The 2027 MLB Little League Classic has separate US and Canadian broadcast records when its announcement agrees with the current schedule.

The builder also refreshes the published 2026/27 NBA regular-season schedule, the 2027 men’s and women’s Six Nations and Ashes fixture lists, and the 2027 Australian Open tournament dates. It imports the NBA’s named US broadcasters, rugby rights by market, and Ashes broadcaster announcements. The Australian Open edition appears in coverage while its individual match schedule is pending. When both NBA schedule endpoints refuse the request (CDN 403, stats timeout), the NBA season falls back to ESPN's per-fixture scoreboard: the team inventory must match the NBA announcement, the season must reconcile to 1,230 fixtures at 82 games per team, and only named US national TV/streaming destinations are listed — local-market rows are excluded so a US listing never implies nationwide availability. A season whose source fails verification is dropped, never served stale, and the coverage report names it under MISSING seasons.

Exact listings also come from ESPN's per-fixture national listings for the Premier League and UEFA cups (US), LaLiga's own operator table for Spain, DAZN Italy for every Serie A match, the DFL Friday/Saturday (Sky) and Sunday (DAZN) split for Germany, and beIN Sports' own EPG for MENA: Arabic numbered feeds, EN 1/2 English feeds and beIN 4K, exact channel only, for the roughly one-week EPG window. Every adapter is fail-closed: if the official page stops carrying the quoted claim, or a fixture cannot be matched uniquely, no listing is added. A network rights holder is never turned into a guessed subchannel.

Run `npm run coverage:report -- --markdown` on a built snapshot to quantify fixtures, exact listings, network-only listings, airtimes and countries per competition, and to see the biggest remaining gaps.

## Build and serve

```sh
npm run catalog:build
npm run catalog:serve
```

Set `CATALOG_PATH` to serve a different snapshot. The default is `.season-catalog/catalog.json`. The server picks up a validated snapshot after an atomic replacement. Use this mode to inspect a local snapshot.

```sh
curl 'http://127.0.0.1:8780/v1/fixtures?competition=premier-league&season=premier-league-2026-27&leagueCountry=GB&country=GB&from=2026-11-27&broadcastsOnly=true'
curl 'http://127.0.0.1:8780/v1/coverage?country=GB'
```

`leagueCountry` filters the competition's country. `country` filters the broadcast listings and prices. A fixture can still appear for a country with no verified listing, unless `broadcastsOnly=true` is set. The catalog reports a network announcement at network precision until a channel or service is explicitly named.

`startsAt` is the event start in UTC. `airsAt` is the published start of the broadcast in UTC and may be earlier than the event. Provisional fixture dates are marked. Pricing is scoped to the market, competition and destination. Offers report their currency, minor-unit amount, billing period, terms, source, verification time, and expiry. Expired offers disappear from the response. Missing airtimes and prices have explicit statuses.

## Add a season or market

The builder accepts normalized input batches after its output path.

```sh
npm run catalog:build -- .season-catalog/catalog.json ./season-input.json
```

A batch has `competitions`, `organizations`, `seasons`, `fixtures` and optional `offers` arrays. Use the generated snapshot as a shape reference. Give each season the IDs from its independently checked fixture inventory in `expectedFixtureIds`. For each market supply the fixture IDs with observed listings in `expectedListedFixtureIds`, whether the list is full or partial. An empty broadcast inventory can carry season rights holders. Sports with different season formats can supply their own fixture IDs and dates.

Use `expectedFixtureCount` when the total is published and some fixture details are still pending. Use `fixtureInventoryStatus: "unannounced"` for a dated edition with no match list. The coverage endpoint reports the inventory status and the expected count when available.

For the worldwide check, supply an independent `competitionInventory` alongside the normalized batches. Each record has `country`, `seasonIds`, `sourceUrl`, `verifiedAt`, and `validUntil`. Include one record for each supported country and a record with `country: null` for international competitions. List all editions in scope from the source inventory so the audit can identify competitions entirely missing from the feed.

If a published market source explicitly states that a fixture has no airing, put the fixture ID and its source URL, verification time, and expiry in that market's optional `noAiring` array. An empty search or missing announcement does not establish a no-airing result.

Each fixture must reference a season and existing participant IDs. Add the exact broadcast country, destination identity, precision and source for each airing. Include prices only when the product's published terms establish its market, plan price, period and destinations. A reconciliation failure leaves the previous snapshot available with its original expiry.

## Release verification

```sh
npm run catalog:audit
npm run catalog:audit -- --worldwide --details
```

The first audit checks all seasons and broadcast markets in the snapshot. The worldwide audit also checks the competition inventory for each country, international competitions, the sports already supported by the feed, and coverage in every supported broadcast market. Both commands verify the logo files over HTTPS and exit with a nonzero status when an audit finds a gap. Add `--details` to include every affected record ID in the JSON output.

The server runs the audit on startup and on snapshot updates when binding publicly or using marketplace authentication. It requires current evidence for kickoff times, exact airings, airtimes and market-specific prices, or an explicit no-airing result. Set `CATALOG_WORLDWIDE=1` to enforce worldwide coverage. For a local release test, set `CATALOG_REQUIRE_COMPLETE=1`. A previous passing snapshot can be served through its evidence expiry if a refresh fails. Local preview keeps provisional times and coverage gaps visible.

## Deploy the API

### Free hosting: Cloudflare Worker + KV (recommended)

No paid host is required. The **Publish catalog to Cloudflare (free tier)**
GitHub workflow runs every 3 hours: it builds the catalog, refuses to
publish anything that fails the sellable gate, splits the snapshot into a
meta value plus per-competition fixture chunks in Cloudflare KV, deploys
the Worker in `deploy/cloudflare/`, and smoke-tests `/livez`, `/healthz`
and `/v1/coverage`. The Worker serves the same endpoints as the Node
server (`/v1/fixtures`, `/v1/fixtures/{id}`, `/v1/competitions`,
`/v1/organizations`, `/v1/coverage`, `/livez`, `/healthz`) with the same
auth (RapidAPI proxy secret or `CATALOG_TOKEN` bearer) and exact-listings
only. When the snapshot passes its `validUntil` or no season is fresh, it
answers 503 — stale data is never sold as current.

Why chunks: the snapshot is about 7 MB (about 5 MB compact). Parsing it
per request would exceed the Workers free CPU limit (10 ms), and one KV
value per fixture would exceed the free KV write limit (1,000 writes/day).
The bundle is about 19 keys (meta plus chunks of at most ~600 KB), so a
3-hour refresh uses about 152 KV writes/day. The Worker loads only the
chunks a request scope needs and caches parsed values per isolate.

Free-tier capacity vs marketplace quotas: Workers free allows 100,000
requests/day and KV 100,000 reads/day. RapidAPI ULTRA is 100,000
requests/month, so one ULTRA customer using their full quota evenly is
about 3,300 requests/day — far inside the free limits. The daily cap only
binds if many customers burst on the same day; then Cloudflare returns
error 1027 until midnight UTC and the fix is the Workers paid plan ($5/mo)
or lower RapidAPI quotas. Note the 100,000/day cap is per Cloudflare
account, shared with whoplaysnow.

One-time setup:

1. In Cloudflare, create a KV namespace for the catalog and note its ID.
   Create an API token with Workers Scripts edit + Workers KV Storage edit
   permissions for the account.
2. In GitHub repository secrets add `CLOUDFLARE_API_TOKEN`,
   `CLOUDFLARE_ACCOUNT_ID`, `CATALOG_TOKEN` (generate a long random value)
   and `RAPIDAPI_PROXY_SECRET` (from the RapidAPI listing; a placeholder
   works until the listing exists, then update it and re-run the workflow).
3. In GitHub repository variables add `CLOUDFLARE_KV_NAMESPACE_ID`, and
   after the first deploy `CATALOG_PUBLIC_URL` set to the Worker origin
   (for example `https://whoseiptv-sports-api.<account>.workers.dev`).
4. Run the workflow once manually. It uploads the snapshot, deploys the
   Worker, sets its secrets and smoke-tests the live API.
5. Point RapidAPI's base URL and the Apify Actor's `CATALOG_API_URL` at the
   Worker origin.

### Paid alternative: Render / Docker host

The Render Blueprint (`whoseiptv-sports-api`) and the Docker Compose file
run the Node server with in-container 3-hour refresh. They cost money
(Render Starter + disk) but remove the Workers CPU/request caps. For
Apify with this host, set the repository variable `CATALOG_PUBLIC_URL` to
the assigned HTTPS origin and add repository secrets `CATALOG_TOKEN` and
`APIFY_TOKEN`; the **Prepare private Apify Actor** workflow configures the
credential as a runtime secret.

- `GET /livez` returns 200 while the process is running.
- `GET /healthz` uses the API credentials and returns 200 only when a current approved snapshot is available.
- API calls return 503 until there is a current approved snapshot. The same applies after its evidence expires.

## Marketplace integration

For RapidAPI, import [the OpenAPI file](../marketplaces/rapidapi.openapi.yaml). Configure the base URL to the Cloudflare Worker origin (or the Node host) and set `RAPIDAPI_PROXY_SECRET` to the proxy secret on the Worker/host. A direct bearer token can be enabled with `CATALOG_TOKEN`.

For Apify, build from [the Actor directory](../marketplaces/apify). Set `CATALOG_API_URL` and either `CATALOG_TOKEN` or both `RAPIDAPI_KEY` and `RAPIDAPI_HOST` as environment secrets. Choose fixtures for schedules, broadcast prices and associated logos, competitions for league and organizer records, or organizations for clubs and institutions. A run checks the snapshot generation while paging and fails if it changes, if a fixture schedule is stale, or if the result exceeds the requested size limit.

### Customer keys and pricing

RapidAPI creates a key for each customer's app. Its gateway checks subscription plans and counts requests. Set the gateway's proxy secret on the server using `RAPIDAPI_PROXY_SECRET`. Keep server credentials in the deployment or Actor environment.

Paid listing only. No free tier and no free sample: a sample is a paid run.

| Plan | Monthly price | Requests per month |
| --- | --- | --- |
| BASIC | $9 | 1,000 |
| PRO | $29 | 10,000 |
| ULTRA | $79 | 100,000 |

Set a hard limit on the Requests object for each plan. All plans return the same verified data fields; plans differ by request quota only. Overage is $0.002 per request. Test each paid subscription before enabling public sales.

Apify customers use their own Apify account and token. In the Actor's Publishing tab, select pay per event and set `apify-default-dataset-item` as the primary event. Set $0.002 per exported record ($2 per 1,000) and a $2 minimum charge per run if the console offers it. The Actor checks the customer's spending limit against the entire result before writing rows. There is no free sample: the sample is a paid run capped at 1,000 records.

### Verify the live setup

Set `CATALOG_PUBLIC_URL` to the deployed HTTPS origin and use the deployment's bearer secret as `CATALOG_TOKEN`. Set `CATALOG_TEST_FIXTURE_ID` and `CATALOG_TEST_COUNTRY` to a fixture and market with a confirmed start, exact airing and current price. Run `npm run catalog:verify-launch -- --origin` to check readiness, authentication and that listing.

After configuring private test subscriptions and the Actor, set `RAPIDAPI_HOST`, `RAPIDAPI_BASIC_KEY`, `RAPIDAPI_PRO_KEY`, `RAPIDAPI_ULTRA_KEY`, `APIFY_ACTOR_ID` and `APIFY_TOKEN`. Set the maximum spend for the test Actor run in `APIFY_TEST_MAX_USD`. Run `npm run catalog:verify-launch` to compare the fixture returned by each plan with the hosted API and to run a capped Apify export. If you changed the plan limits, set `RAPIDAPI_BASIC_LIMIT`, `RAPIDAPI_PRO_LIMIT` and `RAPIDAPI_ULTRA_LIMIT` to the configured quotas. Keep keys and tokens in the environment where you run the check.

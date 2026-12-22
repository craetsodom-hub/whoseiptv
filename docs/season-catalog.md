# Sports season catalog

The catalog includes fixtures for the 2026/27 Premier League season and published sessions for the 2026 Formula 1 season. It carries the Premier League club roster and badges, competition and organizer logos, UK broadcast announcements and published channel airtimes, and UK day-pass and monthly streaming offers. The football calendar applies published fixture amendments and verifies historical kickoffs against completed results. The racing catalog includes verified UK and US session airings where the broadcaster has published an exact listing. It retains season rights information for other markets. US pricing includes the standard monthly plan and free live practice for fixtures with a verified US airing.

The 2026/27 NHL regular season includes all 32 clubs. Each game is checked against both clubs’ schedules. National TV and streaming listings carry a broadcast country. Canadian games listed on Prime include monthly and annual prices when current membership and game coverage can both be verified. Filter the NHL by either US or CA using `leagueCountry`.

The catalog includes the complete 2026/27 LaLiga, Bundesliga, Serie A and Ligue 1 regular-season schedules, the 2026 NFL regular season, and the 2027 MLB regular season. It imports published qualifiers, league-phase matches and subsequent draws for the Champions League, Europa League and Conference League. Each European cup’s expected total includes knockout fixtures whose participants may still be undecided.

MLS includes all 510 regular-season games and published playoff fixtures. A conditional series decider has a provisional start until both clubs have won a game. US, Canadian, British and Australian Apple TV listings carry the standard monthly renewal price when verified.

LaLiga listings include verified US and French viewing plans. Australian listings use the broadcaster’s published schedule for airtimes and include the required base subscription in the price. US NFL listings can depend on the local station. The 2027 MLB Little League Classic has separate US and Canadian broadcast records when its announcement agrees with the current schedule.

The builder also refreshes the published 2026/27 NBA regular-season schedule, the 2027 men’s and women’s Six Nations and Ashes fixture lists, and the 2027 Australian Open tournament dates. It imports the NBA’s named US broadcasters, rugby rights by market, and Ashes broadcaster announcements. The Australian Open edition appears in coverage while its individual match schedule is pending.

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

The Render Blueprint configures the production service under the name `whoseiptv-sports-api`, an automatically generated access token, a 1 GB persistent disk, and the worldwide release check. The Starter instance and disk incur hosting charges when deployed. The Blueprint opens in the seller’s own Render account. [Deploy the catalog](https://dashboard.render.com/blueprint/new?repo=https://github.com/craetsodom-hub/whoseiptv)

For Apify, the **Prepare private Apify Actor** GitHub workflow uses the authenticated seller’s username to find or create the private `whoseiptv-season-catalog` Actor. Set the repository variable `CATALOG_PUBLIC_URL` to the actual HTTPS origin Render assigned, and add repository secrets `CATALOG_TOKEN` and `APIFY_TOKEN`. The workflow configures the catalog credential as a runtime secret and verifies the built commit. Marketplace publishing and subscription tests use the steps below.

The **Check worldwide sales readiness** workflow builds the full catalog twice a day and saves the dated worldwide audit. Its summary reports whether sales can open. An execution error fails the workflow. An outstanding coverage issue keeps sales blocked.

Use the repository's Docker image on an always-running host with persistent storage. The included Compose file runs one API process, keeps the accepted snapshot on disk and serves HTTPS. Point the API hostname at the host and make ports 80 and 443 available. Set the hostname and at least one credential in the deployment environment.

```sh
export CATALOG_DOMAIN=api.example.com
export CATALOG_TOKEN=replace-with-a-generated-secret
docker compose up -d --build
```

The container builds on startup and then refreshes on a three-hour interval. Each refresh builds an isolated candidate, verifies its logos and release coverage, and promotes it atomically if it passes. A failed or blocked run retains the last accepted file and its original expiry. The container writes a `catalog_refresh` log with `published`, `blocked`, or `failed`. Keep only one running refresh process per catalog volume.

- `GET /livez` returns 200 while the process is running.
- `GET /healthz` uses the API credentials and returns 200 only when a current approved snapshot is available.
- API calls return 503 until there is a current approved snapshot. The same applies after its evidence expires.

Use the log outcome and authenticated readiness check for deployment alerts. Docker enables worldwide coverage by default. To add trusted normalized season batches, mount their directory read-only in a Compose override and set `CATALOG_INPUT_DIR` to that path. The worker loads its JSON files on every refresh.

## Marketplace integration

For RapidAPI, import [the OpenAPI file](../marketplaces/rapidapi.openapi.yaml). Host the catalog with `CATALOG_HOST=0.0.0.0` and set `RAPIDAPI_PROXY_SECRET` to the proxy secret. Configure the base URL to the hosted service. A direct bearer token can be enabled with `CATALOG_TOKEN`.

For Apify, build from [the Actor directory](../marketplaces/apify). Set `CATALOG_API_URL` and either `CATALOG_TOKEN` or both `RAPIDAPI_KEY` and `RAPIDAPI_HOST` as environment secrets. Choose fixtures for schedules, broadcast prices and associated logos, competitions for league and organizer records, or organizations for clubs and institutions. A run checks the snapshot generation while paging and fails if it changes, if a fixture schedule is stale, or if the result exceeds the requested size limit.

### Customer keys and pricing

RapidAPI creates a key for each customer's app. Its gateway checks subscription plans and counts requests. Set the gateway's proxy secret on the server using `RAPIDAPI_PROXY_SECRET`. Keep server credentials in the deployment or Actor environment.

Paid listing only. No free tier and no free sample: a sample is a paid run.

| Plan | Monthly price | Requests per month |
| --- | --- | --- |
| BASIC | $19 | 1,000 |
| PRO | $49 | 10,000 |
| ULTRA | $149 | 100,000 |

Set a hard limit on the Requests object for each plan. All plans return the same verified data fields; plans differ by request quota only. Overage, if enabled, is $0.005 per request. Test each paid subscription before enabling public sales.

Apify customers use their own Apify account and token. In the Actor's Publishing tab, select pay per event and set `apify-default-dataset-item` as the primary event. Set $0.005 per exported record ($5 per 1,000) and a $5 minimum charge per run if the console offers it. The Actor checks the customer's spending limit against the entire result before writing rows. There is no free sample: the sample is a paid run capped at 1,000 records.

### Verify the live setup

Set `CATALOG_PUBLIC_URL` to the deployed HTTPS origin and use the deployment's bearer secret as `CATALOG_TOKEN`. Set `CATALOG_TEST_FIXTURE_ID` and `CATALOG_TEST_COUNTRY` to a fixture and market with a confirmed start, exact airing and current price. Run `npm run catalog:verify-launch -- --origin` to check readiness, authentication and that listing.

After configuring private test subscriptions and the Actor, set `RAPIDAPI_HOST`, `RAPIDAPI_BASIC_KEY`, `RAPIDAPI_PRO_KEY`, `RAPIDAPI_ULTRA_KEY`, `APIFY_ACTOR_ID` and `APIFY_TOKEN`. Set the maximum spend for the test Actor run in `APIFY_TEST_MAX_USD`. Run `npm run catalog:verify-launch` to compare the fixture returned by each plan with the hosted API and to run a capped Apify export. If you changed the plan limits, set `RAPIDAPI_BASIC_LIMIT`, `RAPIDAPI_PRO_LIMIT` and `RAPIDAPI_ULTRA_LIMIT` to the configured quotas. Keep keys and tokens in the environment where you run the check.

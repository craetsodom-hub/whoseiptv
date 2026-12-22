# Sports schedules, broadcasters and viewing prices

Export verified sports season data: fixtures with UTC kickoff times, teams and
logos, and — per country — the exact channel or streaming service showing each
match, its airtime, and current viewing prices.

## What you get

- **Fixtures** for major football leagues and cups, Formula 1, NBA, NHL, NFL,
  MLB, MLS, rugby and tennis seasons (check the coverage data for the exact
  seasons and markets currently verified).
- **Broadcast listings per country**: only exact, currently verified
  channel/service assignments. Rights holders are never presented as an exact
  channel. If a listing is not verified, it is omitted — never guessed.
- **Prices**: current published viewing offers with currency, billing period,
  terms, source and expiry. Expired offers disappear.
- **Competitions and organizations**: leagues, cups, clubs and organizers with
  logos.

Every record carries its source URL, verification time and expiry, plus honest
status fields (`scheduleStatus`, `broadcastStatus`, `airtimeStatus`,
`priceStatus`) so you always know what is proven and what is not.

## Pricing

Pay per result: **$5 per 1,000 records** ($0.005 per record), **$5 minimum per
run**. There is no free sample — a sample is a paid run capped at 1,000 records
(set `maxRecords` to 1000 and narrow the filters, for example one competition,
one season, one country, next 7 days).

The run checks your spending limit against the full result before writing any
rows, fails if the result exceeds `maxRecords`, and fails rather than export a
stale season.

## Input

- `dataset`: `fixtures` (default), `competitions` or `organizations`
- Filters: `sport`, `competition`, `season`, `kind`, `leagueCountry`,
  `country` (broadcast market), `organization`, `from`, `to`,
  `broadcastsOnly`
- `maxRecords`: hard cap, default 1000

Example: Premier League fixtures in Great Britain with verified broadcasts —
`dataset=fixtures`, `competition=premier-league`, `country=GB`,
`broadcastsOnly=true`.

## Accuracy promise

Data refreshes automatically every 3 hours from official sources. Stale
schedules are refused, expired prices are removed, and missing channels stay
missing. What you buy is what is proven at export time.

## Seller setup (not buyer-facing)

Set Actor environment secrets `CATALOG_API_URL` to the deployed Cloudflare
Worker origin (for example `https://whoseiptv-sports-api.<account>.workers.dev`)
and `CATALOG_TOKEN` to the same secret configured on the Worker. The Worker
serves only exact, fresh listings and answers 503 when its snapshot is stale,
so Actor runs fail honestly instead of exporting expired data.

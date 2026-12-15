# WhoseIPTV sports data API

Build a sports calendar, match broadcaster listings to a viewer’s market, or track changes to fixture start times. Each listing carries the available source evidence. Coverage varies by season and territory. A broadcaster’s competition rights can be known before the channel or airtime for a particular event is announced.

## What customers receive

| Dataset | Contents | API operation |
| --- | --- | --- |
| Events | Short-window schedule, teams, artwork links, aliases, broadcaster identities, destination precision, regional scope, available language evidence and competition rights | `GET /v1/feeds/events` |
| Broadcast coverage | Event/territory observations, exact destinations, unresolved rights, rejection reasons, source summaries and collection success counts | `GET /v1/feeds/broadcast-coverage` |
| Season times | Stable IDs, UTC kickoffs, time changes, provisional dates, coverage and per-season expiry | `GET /v1/feeds/season-times` |
| Fixtures | Season calendar with participants, event starts, verified market listings, broadcast starts and available subscription prices | `GET /v1/fixtures`, `GET /v1/fixtures/{id}` |
| Competitions and organizations | Leagues, cups, organizers, teams and available logo links | `GET /v1/competitions`, `GET /v1/organizations` |
| Seasons and coverage | Edition inventories, expected fixtures, market inventories, explicit no-airing evidence and coverage gaps | `GET /v1/seasons`, `GET /v1/coverage` |
| Offers and competition inventory | Current prices, currency, billing period, scope and evidence. Independently sourced competition inventories when supplied | `GET /v1/offers`, `GET /v1/competition-inventory` |

The three bulk feeds follow the repository's scheduled publications. The server checks GitHub on demand up to once per minute per dataset. Events expire at the publisher's deadline. Broadcast coverage expires twelve hours after its pipeline generation. Each season calendar expires independently. Raw transport errors are omitted from coverage exports. API calls return 503 when current data is unavailable. The season catalog refresh worker builds its own snapshot and reports its own generation.

Catalog lists return `data`, `total`, `nextOffset` and `generatedAt`. Pass the preceding generation and next offset to continue. A 409 means the catalog changed and the download should restart. Use `country` for the viewing market and `leagueCountry` for the competition’s home market. An empty inventory is a valid result. A null start time clears a previously saved kickoff.

## First request

For a private origin test, set `API_ORIGIN` to the assigned HTTPS URL and keep the provider credential in the environment.

```sh
curl -fsS -H "Authorization: Bearer $CATALOG_TOKEN" "$API_ORIGIN/v1/feeds/events"
curl -fsS -H "Authorization: Bearer $CATALOG_TOKEN" "$API_ORIGIN/v1/fixtures?country=GB&limit=1"
```

In a marketplace listing use its generated customer example, subscriber key and gateway hostname. Keep the provider credential in the gateway's private backend configuration. The repository publishes the bulk JSON publicly. The paid product can offer maintained endpoints, normalized queries, market filters, evidence, pricing joins and managed exports. A subscriber seeking exclusive source data can already download the public snapshots.

## Free private preview

The repository-root Apify Actor runs independently of a hosted API. Build from the repository root using its `.actor/actor.json`. Choose `events`, `broadcast-coverage` or `season-times` for a published snapshot. A catalog dataset builds a fresh observed catalog during the run, which can take several minutes. Apify provides an HTTPS run API for every Actor. Use an account token in the Authorization header. An events export on the command line looks like this.

```sh
curl -fsS -X POST -H "Authorization: Bearer $APIFY_TOKEN" -H "Content-Type: application/json" \
  -d '{"dataset":"events","maxRecords":100}' \
  "https://api.apify.com/v2/actors/$APIFY_ACTOR_ID/run-sync-get-dataset-items"
```

Use an asynchronous Actor run for catalog builds that may exceed the synchronous request timeout. Poll the run to completion and read its default dataset. Each result is one event, event/territory observation, season fixture or catalog row according to the selected dataset. Bulk document metadata, including empty seasons and aggregate coverage, is saved in the run’s `EXPORT_SUMMARY` key. The origin-backed Actor under `marketplaces/apify` reuses a hosted catalog for faster repeat exports.

The root Actor also supports a stable private HTTPS origin through Apify's Server tab. Configure a secret `CATALOG_TOKEN` and the desired `PUBLISHED_FEEDS` on the Actor version. Send the origin token in `Authorization: Bearer …` and the platform token in `X-Apify-Authorization: Bearer …`. A marketplace gateway should hold an Actor-scoped Apify token as a private header. The server rebuilds the catalog on cold start and returns 503 for catalog requests until ready. Bulk feeds warm independently. Idle runs stop automatically, and requests consume the account's usage allowance. [Apify server authentication and limits](https://docs.apify.com/actors/running/server-actors)

For a private REST preview on Render, use the custom Blueprint path `render-free.yaml` on the branch that contains it. The configuration requests a free service and uses ephemeral storage. Use a workspace without a payment method for a zero-cash test. The provider assigns an HTTPS hostname. The service sleeps when idle, rebuilds its catalog after a cold start, and can be suspended at its limits. Use `/livez` for process status and authenticated `/healthz` for catalog readiness. Smoke-test each advertised feed separately. [Render free service limits](https://render.com/docs/free)

For an existing Docker host, see the [catalog deployment guide](../docs/season-catalog.md). For an observed-coverage product set `CATALOG_RELEASE_MODE=observed` and `CATALOG_WORLDWIDE=0`. It validates source evidence and inventory joins, requires current seasons, caps snapshot life at twelve hours and exposes the recorded precision and gaps. It does not certify external logo availability. Run `npm run catalog:audit -- path/to/catalog.json --observed` to check the snapshot. For a complete worldwide product the existing `--worldwide` audit must pass. Enable the bulk documents included in the product with the comma-separated `PUBLISHED_FEEDS` setting. These bulk routes are independent of catalog readiness.

## Marketplace submission

If your TheSportsDB agreement supplies a production API key, set it as the GitHub Actions repository secret `THESPORTSDB_API_KEY` for the feed refresh on main. Without it, the existing generator uses the public development key. Customer-facing credentials are issued separately by each marketplace.

| Channel | Prepared integration | What the seller must configure |
| --- | --- | --- |
| RapidAPI | Import the [bulk feeds specification](published-feeds.openapi.yaml) and [season catalog specification](rapidapi.openapi.yaml) as two products, or select the operations appropriate to the plan. | Set the real origin, configure its private proxy secret, choose quotas and prices, and check a customer subscription. [RapidAPI provider setup](https://docs.rapidapi.com/docs/add-an-api-basics) |
| Apify Store | Self-contained repository-root Actor and origin-backed export Actor. | Choose included datasets, configure row pricing and a sample run, check payout details, and review the public listing. [Apify pay-per-event pricing](https://docs.apify.com/actors/monetize/pay-per-event) |
| API.market | OpenAPI 3.0 sources for both products. | Create the API source and backend connection with private origin authentication. Select endpoints, price the product and submit it for review. [API.market product setup](https://docs.api.market/seller-docs/what-is-an-api-product) |
| AWS Data Exchange | REST contract for the API asset. | Register as a seller, configure an Amazon API Gateway REST API and its resource policy, add the API asset to a revision, and test subscriber access before publication. [AWS API product workflow](https://docs.aws.amazon.com/data-exchange/latest/userguide/publish-API-product.html) |
| Microsoft Marketplace and Google Cloud Marketplace | The data API can supply a SaaS offer. | These channels still need account provisioning, entitlement lifecycle and the applicable billing integration. [Microsoft SaaS fulfillment](https://learn.microsoft.com/en-us/partner-center/marketplace-offers/pc-saas-fulfillment-apis) · [Google Cloud entitlements](https://docs.cloud.google.com/marketplace/docs/partners/integrated-saas/manage-entitlements) |

For each offer, confirm privately which upstream sources, artwork, fields, customer uses, territories, attribution and marketplaces your agreement covers. A broadcast rights holder in the feed identifies who may show a competition. Permission to resell the underlying schedule or artwork comes from the applicable grant. TheSportsDB’s terms require specific resale permission and describe image-level documentation. If a grant covers only some fields within a dataset, tailor the export before listing it. [TheSportsDB terms](https://www.thesportsdb.com/docs_terms_of_use.php)

Account for bulk response sizes when choosing plans. Confirm the price, support contact, customer terms, eligibility and payout account in each seller dashboard. Test an authorized request, an expired or unauthorized subscription, quota enforcement and the amount charged through each live gateway. The specs and private Actor can be tested independently of a paid launch.

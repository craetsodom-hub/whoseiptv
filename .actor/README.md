# WhoseIPTV sports schedules and broadcast data

Export fixtures, published start times and broadcaster listings for a sports app or viewing guide. Select `events` for the short-window schedule. Select `fixtures` to search a season calendar and see the channels or streaming services reported in a particular market.

```json
{"dataset":"events","maxRecords":100}
```

For a country-specific fixture export, use the broadcast country and a date range.

```json
{"dataset":"fixtures","country":"GB","sport":"football","from":"2026-12-07","to":"2026-12-13","broadcastsOnly":true,"maxRecords":200}
```

Each run writes JSON records to its default dataset. Download them using Apify's JSON or CSV export. The run’s **Record count and feed metadata** output preserves the bulk feed headers, the season inventory and coverage summaries when applicable. `maxRecords` sets the largest acceptable result. A larger result stops the run before records are written.

| Dataset | One result represents |
| --- | --- |
| events | A short-window event with its teams, broadcaster evidence and rights metadata |
| season-times | A season event with its stable ID, date, kickoff status and change timestamp |
| broadcast-coverage | An event and territory examined for a broadcast listing |
| fixtures | A fixture with participants, available airings and current local price evidence |
| competitions, organizations, seasons | A competition, club or other organization, or season inventory |
| offers | A current plan price with currency, billing period and market scope |
| coverage, competition-inventory | A season coverage record or an independently sourced country inventory |

Use the bulk datasets without filters. Catalog exports accept the filters listed in the input form for that dataset. Prices describe the viewing plans offered by broadcasters. A rights holder, service, network and exact channel carry different levels of precision. The data includes available schedules and artwork links. Video playback requires a separate viewing service.

The short-window feed has a twelve-hour validity window. Season calendars carry individual expiries and can be partial before the schedule is announced. A null start time clears a previously saved kickoff. Catalog exports rebuild current evidence on demand and can take several minutes. Refer to the generation time in each response when comparing datasets from separate runs.

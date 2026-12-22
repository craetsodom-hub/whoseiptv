// Split a validated catalog snapshot into small KV values the free-tier
// Worker can parse inside its CPU budget. One meta value (competitions,
// organizations, stripped seasons, offers) plus fixture chunks grouped by
// competition and split until each chunk is at most ~600 KB of JSON.
// The full snapshot is ~7 MB / ~5 MB compact; parsing it per request would
// blow the Workers free CPU limit, and one KV value per fixture would blow
// the free KV write limit (1,000 writes/day) at a 3-hour refresh.
export const MAX_CHUNK_BYTES = 600_000
export const META_KEY = 'catalog:meta'

const encoder = new TextEncoder()
const bytes = value => encoder.encode(value).length

function stripSeason(season) {
  const { expectedFixtureIds, markets, ...rest } = season
  return {
    ...rest,
    fixtureCount: expectedFixtureIds.length,
    markets: markets.map(({ expectedListedFixtureIds, ...market }) => ({
      ...market,
      listedFixtureCount: expectedListedFixtureIds.length
    }))
  }
}

function splitChunks(rows) {
  const json = JSON.stringify(rows)
  if (bytes(json) <= MAX_CHUNK_BYTES || rows.length <= 1) return [json]
  const half = Math.floor(rows.length / 2)
  return [...splitChunks(rows.slice(0, half)), ...splitChunks(rows.slice(half))]
}

/**
 * Returns { entries: [{key, value}], meta } ready for `wrangler kv bulk put`.
 * Caller must have validated the catalog (indexCatalog + verifySellable)
 * before publishing; this function only reshapes it.
 */
export function buildBundle(catalog, { validUntil } = {}) {
  const seasonCompetition = new Map(catalog.seasons.map(season => [season.id, season.competitionId]))
  const byCompetition = new Map()
  for (const fixture of catalog.fixtures) {
    const competitionId = seasonCompetition.get(fixture.seasonId)
    if (!byCompetition.has(competitionId)) byCompetition.set(competitionId, [])
    byCompetition.get(competitionId).push(fixture)
  }
  const entries = []
  const chunks = {}
  for (const [competitionId, rows] of [...byCompetition].sort(([a], [b]) => a.localeCompare(b))) {
    rows.sort((a, b) => a.date.localeCompare(b.date) || (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.id.localeCompare(b.id))
    chunks[competitionId] = splitChunks(rows).map((value, index) => {
      const key = `catalog:fixtures:${competitionId}:${index}`
      entries.push({ key, value })
      return key
    })
  }
  const meta = {
    schemaVersion: 1,
    generatedAt: catalog.generatedAt,
    // After this instant the Worker must answer 503, never sell stale data.
    validUntil: validUntil ?? null,
    competitions: catalog.competitions,
    organizations: catalog.organizations,
    seasons: catalog.seasons.map(stripSeason),
    offers: catalog.offers,
    chunks
  }
  entries.unshift({ key: META_KEY, value: JSON.stringify(meta) })
  return { entries, meta }
}

// Free-tier Cloudflare Worker serving the sports catalog API.
// GitHub Actions builds + verifies the snapshot every 3 hours and uploads
// it to KV as meta + per-competition fixture chunks (see bundle.mjs).
// The Worker loads only the chunks a request scope needs and caches parsed
// values in the isolate, keyed by snapshot generation. A stale snapshot
// (past meta.validUntil, or no fresh season) answers 503 — stale data is
// never sold as current. Auth matches the Node server: RapidAPI proxy
// secret header or direct CATALOG_TOKEN bearer. Exact listings only.
import { catalogFetchHandler } from '../../scripts/catalog/api.mjs'
import { isFresh } from '../../scripts/catalog/model.mjs'
import { META_KEY } from './bundle.mjs'

let cache = { generation: null, meta: null, metaAt: 0, chunks: new Map() }
const META_TTL_MS = 60_000 // bounds KV reads; expiry is still enforced from cached meta

async function loadMeta(kv, now) {
  if (cache.meta && now - cache.metaAt < META_TTL_MS) return cache.meta
  const raw = await kv.get(META_KEY)
  if (!raw) throw new Error('No catalog snapshot published')
  const meta = JSON.parse(raw)
  if (cache.generation !== meta.generatedAt) {
    cache = { generation: meta.generatedAt, meta, metaAt: now, chunks: new Map() }
  }
  cache.metaAt = now
  return cache.meta
}

async function loadChunk(kv, key) {
  if (!cache.chunks.has(key)) {
    const raw = await kv.get(key)
    if (!raw) throw new Error(`Missing catalog chunk ${key}`)
    cache.chunks.set(key, JSON.parse(raw))
  }
  return cache.chunks.get(key)
}

function competitionsInScope(meta, url) {
  const competitions = new Map(meta.competitions.map(row => [row.id, row]))
  const seasonId = url.searchParams.get('season')
  const competitionId = url.searchParams.get('competition')
  const sport = url.searchParams.get('sport')
  const kind = url.searchParams.get('kind')
  const leagueCountry = url.searchParams.get('leagueCountry')
  if (!seasonId && !competitionId && !sport && !kind && !leagueCountry) return null // all
  const ids = new Set()
  for (const season of meta.seasons) {
    const competition = competitions.get(season.competitionId)
    if (seasonId && season.id !== seasonId) continue
    if (competitionId && competition.id !== competitionId) continue
    if (sport && competition.sport !== sport) continue
    if (kind && competition.kind !== kind) continue
    if (leagueCountry && competition.leagueCountry !== leagueCountry &&
        !competition.leagueCountries?.includes(leagueCountry)) continue
    ids.add(competition.id)
  }
  return ids
}

async function snapshot(env, url, now) {
  const meta = await loadMeta(env.CATALOG_KV, now)
  if (meta.validUntil && now >= Date.parse(meta.validUntil)) {
    throw new Error('Catalog snapshot expired')
  }
  if (!meta.seasons.some(season => isFresh(season, now))) {
    throw new Error('Catalog has no current season')
  }
  const needsFixtures = url.pathname.startsWith('/v1/fixtures')
  let fixtures = []
  if (needsFixtures) {
    // A single-fixture lookup has no competition scope, so it scans chunks
    // (warm isolates keep them cached). List requests load only their scope.
    const scope = /^\/v1\/fixtures\//.test(url.pathname) ? null : competitionsInScope(meta, url)
    const keys = Object.entries(meta.chunks)
      .filter(([competitionId]) => !scope || scope.has(competitionId))
      .flatMap(([, chunkKeys]) => chunkKeys)
    const parts = await Promise.all(keys.map(key => loadChunk(env.CATALOG_KV, key)))
    fixtures = parts.flat()
    fixtures.sort((a, b) => a.date.localeCompare(b.date) ||
      (a.startsAt ?? '').localeCompare(b.startsAt ?? '') || a.id.localeCompare(b.id))
  }
  const byId = rows => new Map(rows.map(row => [row.id, row]))
  return {
    generatedAt: meta.generatedAt,
    organizations: byId(meta.organizations),
    competitions: byId(meta.competitions),
    seasons: byId(meta.seasons),
    offers: byId(meta.offers),
    fixtures: byId(fixtures),
    orderedFixtures: fixtures,
    competitionInventory: new Map()
  }
}

export function createWorker({ clock = Date.now } = {}) {
  return {
    async fetch(request, env) {
      if (!env.CATALOG_KV) {
        return new Response(JSON.stringify({ error: 'catalog_unavailable', message: 'KV binding missing' }),
          { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
      }
      if (!env.CATALOG_TOKEN && !env.RAPIDAPI_PROXY_SECRET) {
        return new Response(JSON.stringify({ error: 'catalog_unavailable', message: 'API credentials not configured' }),
          { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } })
      }
      const handle = catalogFetchHandler({
        snapshot: url => snapshot(env, url, clock()),
        clock,
        token: env.CATALOG_TOKEN,
        proxySecret: env.RAPIDAPI_PROXY_SECRET,
        exactOnly: true
      })
      return handle(request)
    }
  }
}

export default createWorker()

// Test hook: reset the isolate cache between cases.
export function resetCache() {
  cache = { generation: null, meta: null, metaAt: 0, chunks: new Map() }
}

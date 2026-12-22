import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildBundle, MAX_CHUNK_BYTES } from '../deploy/cloudflare/bundle.mjs'
import { createWorker, resetCache } from '../deploy/cloudflare/worker.mjs'

const evidence = {
  sourceUrl: 'https://example.org/schedule',
  verifiedAt: '2026-11-27T09:00:00.000Z',
  validUntil: '2026-11-28T09:00:00.000Z'
}
const now = Date.parse('2026-11-27T10:00:00.000Z')

function catalog() {
  return {
    schemaVersion: 1, generatedAt: evidence.verifiedAt,
    organizations: [
      { id: 'club', name: 'Home', kind: 'club', country: 'ES' },
      { id: 'organizer', name: 'Organizer', kind: 'federation', country: 'ES' }
    ],
    competitions: [{ id: 'league', sport: 'football', kind: 'league', name: 'League',
      leagueCountry: 'ES', organizerId: 'organizer' }],
    seasons: [{
      ...evidence, id: 'league-2026', label: '2026/27', competitionId: 'league',
      startsOn: '2026-08-01', endsOn: '2027-06-30', expectedFixtureIds: ['first'],
      markets: [{ ...evidence, country: 'GB', expectedListedFixtureIds: ['first'] }]
    }],
    fixtures: [{
      id: 'first', seasonId: 'league-2026', title: 'Home v Away', date: '2027-02-21',
      startsAt: '2027-02-21T19:30:00.000Z', startStatus: 'scheduled',
      sourceUrl: evidence.sourceUrl,
      participants: [{ organizationId: 'club', role: 'home' }],
      broadcasts: [
        { ...evidence, country: 'GB', destinationId: 'channel', name: 'Sports channel',
          type: 'channel', kind: 'live', airsAt: '2027-02-21T18:30:00.000Z' },
        { ...evidence, country: 'GB', destinationId: 'network', name: 'Rights network',
          type: 'network', kind: 'live', airsAt: null }
      ]
    }],
    offers: []
  }
}

function mockEnv(entries) {
  const store = new Map(entries.map(entry => [entry.key, entry.value]))
  const reads = []
  return {
    reads,
    CATALOG_TOKEN: 'test-token',
    RAPIDAPI_PROXY_SECRET: 'proxy-secret',
    CATALOG_KV: {
      async get(key) { reads.push(key); return store.get(key) ?? null }
    }
  }
}

test('bundle splits fixtures into bounded chunks and strips inventories', () => {
  const big = catalog()
  big.fixtures = Array.from({ length: 4000 }, (_, i) => ({
    ...structuredClone(big.fixtures[0]), id: `fixture-${i}`, title: `Match ${i} ${'x'.repeat(200)}`
  }))
  big.seasons[0].expectedFixtureIds = big.fixtures.map(row => row.id)
  const { entries, meta } = buildBundle(big, { validUntil: evidence.validUntil })
  assert.ok(entries.length > 2)
  for (const entry of entries) {
    assert.ok(entry.value.length <= MAX_CHUNK_BYTES + 1000, `${entry.key} too large`)
  }
  assert.equal(meta.seasons[0].fixtureCount, 4000)
  assert.equal(meta.seasons[0].expectedFixtureIds, undefined)
  assert.equal(meta.seasons[0].markets[0].listedFixtureCount, 1)
})

test('worker serves endpoints with auth, exact listings only, chunk-scoped reads', async () => {
  resetCache()
  const { entries } = buildBundle(catalog(), { validUntil: evidence.validUntil })
  const env = mockEnv(entries)
  const worker = createWorker({ clock: () => now })
  const call = (path, headers = {}) =>
    worker.fetch(new Request(`https://api.example.com${path}`, { headers }), env)

  assert.equal((await call('/livez')).status, 200)
  assert.equal((await call('/v1/fixtures')).status, 401)
  assert.equal((await call('/v1/fixtures', { Authorization: 'Bearer wrong' })).status, 401)

  const byToken = await call('/v1/fixtures?competition=league&country=GB',
    { Authorization: 'Bearer test-token' })
  assert.equal(byToken.status, 200)
  const page = await byToken.json()
  assert.equal(page.total, 1)
  // Network-level rights are never sold as an exact channel.
  assert.deepEqual(page.data[0].broadcasts.map(row => row.type), ['channel'])
  assert.ok(env.reads.includes('catalog:fixtures:league:0'))

  const byProxy = await call('/v1/fixtures/first?country=GB',
    { 'x-rapidapi-proxy-secret': 'proxy-secret' })
  assert.equal(byProxy.status, 200)
  assert.equal((await byProxy.json()).data.id, 'first')

  for (const path of ['/v1/competitions', '/v1/organizations', '/v1/coverage?country=GB', '/healthz']) {
    const response = await call(path, { Authorization: 'Bearer test-token' })
    assert.equal(response.status, 200, path)
  }
  const coverage = await (await call('/v1/coverage?country=GB',
    { Authorization: 'Bearer test-token' })).json()
  assert.equal(coverage.data[0].fixtureCount, 1)
  assert.equal(coverage.data[0].markets[0].listedFixtureCount, 1)
})

test('worker answers 503 when snapshot is stale, missing, or unconfigured', async () => {
  resetCache()
  const { entries } = buildBundle(catalog(), { validUntil: evidence.validUntil })
  const stale = createWorker({ clock: () => Date.parse(evidence.validUntil) })
  const response = await stale.fetch(
    new Request('https://api.example.com/v1/fixtures', { headers: { Authorization: 'Bearer test-token' } }),
    mockEnv(entries))
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error, 'catalog_unavailable')

  resetCache()
  const fresh = createWorker({ clock: () => now })
  const missing = await fresh.fetch(
    new Request('https://api.example.com/v1/fixtures', { headers: { Authorization: 'Bearer test-token' } }),
    mockEnv([]))
  assert.equal(missing.status, 503)

  const unconfigured = await fresh.fetch(
    new Request('https://api.example.com/v1/fixtures'), { CATALOG_KV: mockEnv(entries).CATALOG_KV })
  assert.equal(unconfigured.status, 503)
})

import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { catalogHandler } from '../scripts/catalog/api.mjs'
import { publishedFeeds } from '../scripts/catalog/published-feeds.mjs'
import { exportPublished } from '../marketplaces/apify/published.mjs'

const start = Date.parse('2026-12-07T08:00:00Z')
const iso = offset => new Date(start + offset).toISOString()
const events = {
  schemaVersion: 1, generatedAtEpochSeconds: start / 1000, validUntilEpochSeconds: start / 1000 + 300, events: []
}

test('feed routes authenticate before reading, coalesce refresh and stop serving at expiry', async t => {
  let now = start
  let attempts = 0
  let response = events
  const read = publishedFeeds('events', { clock: () => now, request: async () => {
    attempts++
    return Response.json(response)
  } })
  const server = createServer(catalogHandler({ token: 'test-secret', publishedFeed: read }))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const get = (path, token = 'test-secret') => fetch('http://127.0.0.1:' + server.address().port + '/v1/feeds/' + path,
    { headers: { authorization: 'Bearer ' + token } })
  assert.equal((await get('events', '')).status, 401)
  assert.equal((await get('season-times')).status, 404)
  assert.equal((await get('events?x=1')).status, 400)
  assert.equal(attempts, 0)
  const results = await Promise.all([get('events'), get('events')])
  for (const result of results) assert.deepEqual(await result.json(), events)
  assert.equal(attempts, 1)
  response = {}
  now += 60_001
  assert.deepEqual(await (await get('events')).json(), events)
  now = events.validUntilEpochSeconds * 1000
  assert.equal((await get('events')).status, 503)
})

test('season expiry is independent and exports preserve empty seasons and the record limit', async () => {
  let now = start
  const event = { id: 'one', date: '2026-12-08', changedAt: iso(0), startsAt: null, status: 'unannounced' }
  const season = { id: 'a', checkedAt: iso(0), validUntil: iso(1000), events: [event] }
  const data = { schemaVersion: 1, generatedAt: iso(0), seasons: [season, { ...season, id: 'b', validUntil: iso(2000), events: [] }] }
  const read = publishedFeeds('season-times', { clock: () => now, request: async () => Response.json(data) })
  const fresh = JSON.parse(await read('season-times'))
  assert.deepEqual(fresh, data)
  const exported = exportPublished('season-times', fresh, 1)
  assert.deepEqual(exported.rows, [{ seasonId: 'a', ...event }])
  assert.deepEqual(exported.metadata.seasons.map(s => s.id), ['a', 'b'])
  assert.throws(() => exportPublished('season-times', fresh, 0), /maxRecords/)
  now += 1000
  assert.deepEqual(JSON.parse(await read('season-times')).seasons.map(s => s.id), ['b'])
  now += 1000
  await assert.rejects(read('season-times'), /unavailable/)
})

test('coverage preserves source status and provenance while dropping raw transport errors', async () => {
  const adapter = { id: 'example', success: false, failure: 'transport details' }
  const data = { generatedAt: iso(0), adapters: [adapter], allEventDestinations: [],
    events: [{ rejectionReason: 'No destination', sourcesAttempted: [adapter] }],
    summaries: { sport: [], competition: [], territory: [], sourceAdapter: [] },
    pipeline: { generatedAt: iso(0), sourceAttempts: [{ status: 'failed', reason: 'transport details' }] } }
  const read = publishedFeeds('broadcast-coverage', { clock: () => start, request: async () => Response.json(data) })
  const body = await read('broadcast-coverage')
  assert.ok(!body.includes('transport details'))
  const { rows, metadata } = exportPublished('broadcast-coverage', JSON.parse(body), 1)
  assert.equal(rows[0].rejectionReason, 'No destination')
  assert.deepEqual(metadata.pipeline.sourceAttempts, [{ status: 'failed' }])
})

import { validateFeed } from '../feed-core.mjs'
import { isDate, isId, isTimestamp } from './model.mjs'

const root = 'https://raw.githubusercontent.com/craetsodom-hub/whoseiptv'
const paths = new Map([
  ['events', 'main/feed/events/v1/events.json'],
  ['broadcast-coverage', 'main/feed/events/v1/coverage.json'],
  ['season-times', 'season-times/feed/seasons/v1/start-times.json']
])
const maxBytes = 32 * 1024 * 1024
const feedLifetime = 12 * 60 * 60 * 1000

async function download(path, request) {
  const response = await request(root + '/' + path, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error('Published feed unavailable')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > maxBytes) throw new Error('Published feed exceeds size limit')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function requireValid(value) {
  if (!value) throw new Error('Invalid published feed')
}

function snapshot(name, data, now) {
  let generated
  let expires
  if (name === 'events') {
    validateFeed(data, data.generatedAtEpochSeconds)
    requireValid(Number.isSafeInteger(data.generatedAtEpochSeconds) && Number.isSafeInteger(data.validUntilEpochSeconds))
    generated = data.generatedAtEpochSeconds * 1000
    expires = data.validUntilEpochSeconds * 1000
    requireValid(expires <= generated + feedLifetime)
  } else if (name === 'broadcast-coverage') {
    const pipeline = data.pipeline
    requireValid(isTimestamp(pipeline?.generatedAt) && isTimestamp(data.generatedAt) &&
      Array.isArray(data.adapters) && Array.isArray(data.events) && Array.isArray(data.allEventDestinations) &&
      ['sport', 'competition', 'territory', 'sourceAdapter'].every(key => Array.isArray(data.summaries?.[key])) &&
      Array.isArray(pipeline.sourceAttempts))
    generated = Date.parse(pipeline.generatedAt)
    requireValid(Date.parse(data.generatedAt) >= generated && Date.parse(data.generatedAt) <= now)
    expires = generated + feedLifetime
    // Transport diagnostics may contain credential-bearing upstream URLs.
    for (const attempt of pipeline.sourceAttempts) delete attempt.reason
    for (const adapter of data.adapters) delete adapter.failure
    for (const row of data.events) {
      for (const adapter of row.sourcesAttempted) delete adapter.failure
    }
  } else {
    requireValid(data.schemaVersion === 1 && isTimestamp(data.generatedAt) && Array.isArray(data.seasons))
    generated = Date.parse(data.generatedAt)
    for (const season of data.seasons) {
      requireValid(isId(season.id) && isTimestamp(season.checkedAt) && isTimestamp(season.validUntil) &&
        Date.parse(season.checkedAt) <= now && Date.parse(season.checkedAt) < Date.parse(season.validUntil) &&
        Array.isArray(season.events) && season.events.every(row => isId(row.id) && isDate(row.date) &&
          isTimestamp(row.changedAt) && (row.status === 'scheduled' ? isTimestamp(row.startsAt) : row.startsAt === null)))
    }
    data.seasons = data.seasons.filter(row => Date.parse(row.validUntil) > now)
    requireValid(data.seasons.length > 0)
    expires = Math.min(...data.seasons.map(row => Date.parse(row.validUntil)))
  }
  requireValid(generated <= now && expires > now)
  return { generated, expires, body: JSON.stringify(data) }
}

export function publishedFeeds(names = '', { request = fetch, clock = Date.now } = {}) {
  const entries = new Map()
  for (const name of names.split(',').map(name => name.trim()).filter(Boolean)) {
    if (!paths.has(name)) throw new Error('Unknown dataset in PUBLISHED_FEEDS')
    entries.set(name, { nextCheck: 0 })
  }
  async function refresh(name, entry) {
    try {
      const data = await download(paths.get(name), request)
      const candidate = snapshot(name, data, clock())
      if (!entry.current || candidate.generated >= entry.current.generated) entry.current = candidate
      entry.nextCheck = Math.min(entry.current.expires, clock() + 60_000)
    } catch {
      entry.nextCheck = clock() + 10_000
    }
  }
  return async name => {
    const entry = entries.get(name)
    if (!entry) return null
    if (clock() >= entry.nextCheck) {
      entry.pending ??= refresh(name, entry).finally(() => { entry.pending = null })
      await entry.pending
    }
    if (!entry.current || entry.current.expires <= clock()) throw new Error('Feed unavailable')
    return entry.current.body
  }
}

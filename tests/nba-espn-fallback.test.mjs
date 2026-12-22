import assert from 'node:assert/strict'
import test from 'node:test'
import { parseNbaEspnSeason } from '../scripts/catalog/season-expansion.mjs'
import { coverageMarkdown, coverageReport } from '../scripts/catalog/coverage-report.mjs'

const evidence = { verifiedAt: '2026-12-22T21:00:00.000Z', validUntil: '2026-12-23T21:00:00.000Z' }
const teamName = (index) => 'Team ' + (index + 1)
const announcement = [
  ...Array.from({ length: 30 }, (_, index) =>
    `<img src="https://cdn.nba.com/logos/nba/${1610612700 + index}/primary/L/logo.svg" title="${teamName(index)} Logo">`),
  '<img src="https://cdn.nba.com/logos/leagues/logo-nba.svg" alt="NBA Logo">'
].join('')

function event(id, home, away, overrides = {}) {
  return {
    id: String(id),
    season: { type: 2, slug: 'regular-season' },
    links: [{ rel: ['summary', 'desktop'], href: 'https://www.espn.com/nba/game/_/gameId/' + id }],
    competitions: [{
      id: String(id), date: '2026-12-22T00:00Z', timeValid: true, neutralSite: false,
      type: { id: '1', abbreviation: 'STD' },
      status: { type: { name: 'STATUS_SCHEDULED' } },
      competitors: [
        { homeAway: 'home', team: { displayName: teamName(home) } },
        { homeAway: 'away', team: { displayName: teamName(away) } }
      ],
      geoBroadcasts: []
    }],
    ...overrides
  }
}

// 82 rounds of 15 pairings (circle method repeated) = 1,230 fixtures,
// exactly 82 games per team.
function seasonEvents() {
  const events = []
  let id = 401900000
  for (let round = 0; round < 82; round++) {
    const order = [0, ...Array.from({ length: 29 }, (_, i) => ((i + round) % 29) + 1)]
    for (let k = 0; k < 15; k++) {
      const a = order[k]
      const b = order[29 - k]
      events.push(event(id++, round % 2 ? b : a, round % 2 ? a : b))
    }
  }
  return events
}

function pages(events) {
  const months = ['202610', '202611', '202612', '202701', '202702', '202703', '202704']
  return new Map(months.map((month, index) => [month, {
    leagues: [{ slug: 'nba', season: { displayName: '2026-27' } }],
    events: events.filter((_, i) => i % months.length === index)
  }]))
}

test('ESPN fallback reconciles the full NBA season with exact national listings only', () => {
  const events = seasonEvents()
  events[0].competitions[0].geoBroadcasts = [
    { region: 'us', market: { type: 'National' }, type: { shortName: 'Streaming' }, media: { shortName: 'Prime Video' } },
    { region: 'us', market: { type: 'National' }, type: { shortName: 'Streaming' }, media: { shortName: 'Peacock' } },
    { region: 'us', market: { type: 'National' }, type: { shortName: 'TV' }, media: { shortName: 'ESPN' } },
    // Local-market, radio and unknown national rows never become listings.
    { region: 'us', market: { type: 'Home' }, type: { shortName: 'Streaming' }, media: { shortName: 'Local App' } },
    { region: 'us', market: { type: 'National' }, type: { shortName: 'Radio' }, media: { shortName: 'ERADM' } },
    { region: 'us', market: { type: 'National' }, type: { shortName: 'TV' }, media: { shortName: 'Mystery Channel' } }
  ]
  // Preseason and the NBA Cup Championship are not regular-season fixtures.
  events.push(event(401999001, 0, 1, { season: { type: 1, slug: 'preseason' } }))
  const cupFinal = event(401999002, 0, 1)
  cupFinal.competitions[0].type = { id: '39', abbreviation: 'CC' }
  events.push(cupFinal)
  // A published date with an undecided tip time stays unannounced.
  events[1].competitions[0].timeValid = false

  const batch = parseNbaEspnSeason(pages(events), announcement, evidence)
  assert.equal(batch.fixtures.length, 1230)
  assert.equal(batch.organizations.length, 31)
  assert.equal(batch.seasons[0].expectedFixtureCount, 1230)
  const listed = batch.fixtures.find((row) => row.broadcasts.length)
  assert.deepEqual(listed.broadcasts.map((b) => [b.country, b.name, b.type, b.destinationId]), [
    ['US', 'Prime Video', 'service', 'tv-us-prime-video'],
    ['US', 'Peacock', 'service', 'peacock-us'],
    ['US', 'ESPN', 'channel', 'tv-us-espn']
  ])
  assert.deepEqual(batch.seasons[0].markets[0].expectedListedFixtureIds, [listed.id])
  const undecided = batch.fixtures.find((row) => row.startStatus === 'unannounced')
  assert.equal(undecided.startsAt, null)
  // Eastern date, matching the primary NBA parser's gameDateEst.
  assert.equal(listed.date, '2026-12-21')
})

test('ESPN fallback fails closed on an incomplete or foreign inventory', () => {
  assert.throws(() => parseNbaEspnSeason(pages(seasonEvents().slice(1)), announcement, evidence),
    /Incomplete ESPN NBA regular-season inventory/)
  const foreign = seasonEvents()
  foreign[0].competitions[0].competitors[0].team.displayName = 'Seattle SuperSonics'
  assert.throws(() => parseNbaEspnSeason(pages(foreign), announcement, evidence), /Unknown ESPN NBA team/)
  const wrongSeason = pages(seasonEvents())
  wrongSeason.get('202610').leagues[0].season.displayName = '2025-26'
  assert.throws(() => parseNbaEspnSeason(wrongSeason, announcement, evidence), /Invalid ESPN NBA scoreboard/)
})

test('coverage report names dropped seasons instead of omitting them', () => {
  const catalog = {
    generatedAt: '2026-12-22T21:00:00.000Z',
    seasons: [{ id: 'nhl-2026-27', competitionId: 'nhl' }],
    offers: [],
    fixtures: [{ id: 'a', seasonId: 'nhl-2026-27', broadcasts: [] }]
  }
  const report = coverageReport(catalog)
  assert.ok(report.missingCompetitions.includes('nba'))
  assert.ok(report.missingCompetitions.includes('mens-six-nations'))
  assert.ok(!report.missingCompetitions.includes('nhl'))
  assert.match(coverageMarkdown(report), /MISSING seasons \(dropped this build.*nba/)
})

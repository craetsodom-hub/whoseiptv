import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addBundesligaGermany,
  addEspnGeoBroadcasts,
  addEveryMatchService,
  addLaligaSpain,
  addSerieAItaly,
  normalizeTeamName,
  parseLaligaRound
} from '../scripts/catalog/more-broadcasts.mjs'
import { coverageMarkdown, coverageReport } from '../scripts/catalog/coverage-report.mjs'

const evidence = { verifiedAt: '2026-12-22T00:00:00.000Z', validUntil: '2026-12-23T00:00:00.000Z' }

function batch(fixtures, orgs) {
  return {
    organizations: orgs.map(([id, name]) => ({ id, name })),
    competitions: [{ id: 'test' }],
    seasons: [{ id: 'test-2026-27', markets: [] }],
    fixtures
  }
}
const fixture = (id, home, away, startsAt, extra = {}) => ({
  id,
  seasonId: 'test-2026-27',
  title: id,
  date: startsAt.slice(0, 10),
  startsAt,
  startStatus: 'scheduled',
  participants: [
    { organizationId: home, role: 'home' },
    { organizationId: away, role: 'away' }
  ],
  broadcasts: [],
  ...extra
})

test('normalizeTeamName strips prefixes and accents', () => {
  assert.equal(normalizeTeamName('RCD Espanyol de Barcelona'), 'espanyoldebarcelona')
  assert.equal(normalizeTeamName('Atlético Madrid'), 'atleticomadrid')
  assert.equal(normalizeTeamName('Brighton & Hove Albion'), 'brightonandhovealbion')
})

test('ESPN geo broadcasts attach only on exact pairing within the time window', () => {
  const record = batch(
    [
      fixture('a', 'arsenal', 'chelsea', '2026-12-26T17:30:00.000Z'),
      fixture('b', 'arsenal', 'chelsea', '2027-04-10T17:30:00.000Z')
    ],
    [
      ['arsenal', 'Arsenal'],
      ['chelsea', 'Chelsea']
    ]
  )
  const page = {
    events: [
      {
        date: '2026-12-26T17:30Z',
        competitions: [
          {
            date: '2026-12-26T17:30Z',
            competitors: [
              { homeAway: 'home', team: { displayName: 'Arsenal' } },
              { homeAway: 'away', team: { displayName: 'Chelsea' } }
            ],
            geoBroadcasts: [
              { region: 'us', market: { type: 'National' }, type: { shortName: 'STREAMING' }, media: { shortName: 'Peacock' } },
              { region: 'us', market: { type: 'Home' }, type: { shortName: 'TV' }, media: { shortName: 'Local' } }
            ]
          }
        ]
      }
    ]
  }
  const added = addEspnGeoBroadcasts(record, new Map([['202612', page]]), evidence, (m) => 'https://example.com/' + m)
  assert.equal(added, 1)
  assert.equal(record.fixtures[0].broadcasts[0].name, 'Peacock')
  assert.equal(record.fixtures[0].broadcasts[0].country, 'US')
  assert.equal(record.fixtures[1].broadcasts.length, 0)
  assert.equal(record.seasons[0].markets[0].country, 'US')
})

test('every-match service is fail-closed without the official claim', () => {
  const record = batch([fixture('a', 'x', 'y', '2026-12-26T17:30:00.000Z')], [['x', 'X'], ['y', 'Y']])
  const spec = {
    country: 'IT',
    name: 'DAZN',
    destinationId: 'dazn-it',
    sourceUrl: 'https://example.com/',
    pattern: /tutti i dieci incontri/i
  }
  assert.equal(addEveryMatchService(record, '<p>some matches</p>', evidence, spec), 0)
  assert.equal(record.fixtures[0].broadcasts.length, 0)
  assert.equal(addEveryMatchService(record, '<p>tutti i dieci incontri di giornata</p>', evidence, spec), 1)
  assert.equal(record.fixtures[0].broadcasts[0].type, 'service')
})

test('Serie A Italy requires the Lega quote', () => {
  const record = batch([fixture('a', 'x', 'y', '2026-12-26T17:30:00.000Z')], [['x', 'X'], ['y', 'Y']])
  assert.equal(addSerieAItaly(record, 'nothing', evidence), 0)
  assert.equal(
    addSerieAItaly(record, 'Dazn continuerà a trasmettere tutti i dieci incontri di giornata', evidence),
    1
  )
})

test('Bundesliga Germany follows the DFL split and skips midweek', () => {
  const record = batch(
    [
      fixture('fri', 'x', 'y', '2026-12-18T19:30:00.000Z'),
      fixture('sat', 'x', 'y', '2026-12-19T14:30:00.000Z'),
      fixture('sun', 'x', 'y', '2026-12-20T16:30:00.000Z'),
      fixture('tue', 'x', 'y', '2026-12-22T19:30:00.000Z')
    ],
    [['x', 'X'], ['y', 'Y']]
  )
  const html =
    'Sky secures the live rights to all single matches on Friday and Saturday. ' +
    'DAZN will broadcast the Saturday conference and all single matches on Sunday'
  assert.equal(addBundesligaGermany(record, 'changed rights', evidence), 0)
  assert.equal(addBundesligaGermany(record, html, evidence), 3)
  assert.deepEqual(
    record.fixtures.map((f) => f.broadcasts[0]?.name ?? null),
    ['Sky Sport Bundesliga', 'Sky Sport Bundesliga', 'DAZN', null]
  )
})

test('LaLiga Spain reads operator channels from the round table only', () => {
  const html =
    '<script id="__NEXT_DATA__" type="application/json">' +
    JSON.stringify({
      props: {
        matches: [
          {
            id: 1,
            name: 'Temporada 2026/2027 - LALIGA EA SPORTS - RCD Espanyol de Barcelona - FC Barcelona - 18',
            date: '2027-01-02T20:00:00+00:00',
            home_team: { name: 'RCD Espanyol de Barcelona' },
            away_team: { name: 'FC Barcelona' },
            channels: [{ name: 'Movistar LALIGA' }, { name: 'Orange Fútbol 1' }]
          },
          {
            id: 2,
            name: 'Temporada 2025/2026 - old',
            date: '2026-01-02T20:00:00+00:00',
            home_team: { name: 'RCD Espanyol de Barcelona' },
            away_team: { name: 'FC Barcelona' },
            channels: [{ name: 'DAZN' }]
          }
        ]
      }
    }) +
    '</script>'
  assert.equal(parseLaligaRound(html).length, 1)
  const record = batch(
    [fixture('derby', 'esp', 'bar', '2027-01-02T20:00:00.000Z')],
    [
      ['esp', 'Espanyol'],
      ['bar', 'Barcelona']
    ]
  )
  // Short catalog names match laliga.com legal names via explicit aliases.
  assert.equal(addLaligaSpain(record, new Map([[18, html]]), evidence), 2)
  assert.deepEqual(
    record.fixtures[0].broadcasts.map((b) => b.name),
    ['Movistar LALIGA', 'Orange Fútbol 1']
  )
})

test('coverage report quantifies exact, network and missing listings', () => {
  const catalog = {
    generatedAt: '2026-12-22T00:00:00.000Z',
    seasons: [{ id: 's1', competitionId: 'pl' }],
    offers: [{}],
    fixtures: [
      {
        id: 'a',
        seasonId: 's1',
        broadcasts: [
          { country: 'GB', name: 'Sky Sports', type: 'network', airsAt: null },
          { country: 'AU', name: 'Stan Sport', type: 'service', airsAt: '2026-12-26T17:00:00.000Z' }
        ]
      },
      { id: 'b', seasonId: 's1', broadcasts: [] }
    ]
  }
  const report = coverageReport(catalog)
  assert.equal(report.totals.broadcasts, 2)
  assert.equal(report.totals.exact, 1)
  assert.equal(report.totals.networkOnly, 1)
  assert.equal(report.totals.fixturesWithoutBroadcast, 1)
  assert.match(coverageMarkdown(report), /\| pl \| 2 \| 1 \| 1 \| 1 \| 1 \|/)
})

import { addBeinMena, parseBeinMenaCatalogRows } from '../scripts/catalog/more-broadcasts.mjs'

test('beIN MENA exact channels attach per country, never guessed', () => {
  const payload = {
    rows: [
      {
        live: true,
        replay: false,
        startDate: '2026-12-26T14:45:00.000Z',
        channel: { name: 'beIN SPORTS EN 1', provider: { name: 'epg.bein' } },
        data: {
          Live: 'True',
          ChannelName: 'beIN SPORTS EN 1',
          Title: { English: 'Tottenham Hotspur vs Bournemouth - English Premier League 2026/2027 - Week 17' },
          Category: { English: 'English Premier League' }
        }
      },
      {
        live: true,
        replay: false,
        startDate: '2026-12-26T14:45:00.000Z',
        channel: { name: 'beIN SPORTS 1', provider: { name: 'epg.apac.aus' } },
        data: {
          Live: 'True',
          ChannelName: 'beIN SPORTS 1',
          Title: { English: 'Tottenham Hotspur vs Bournemouth - English Premier League 2026/2027' },
          Category: { English: 'English Premier League' }
        }
      }
    ]
  }
  assert.equal(parseBeinMenaCatalogRows(payload).length, 1)
  const record = batch(
    [fixture('spurs', 'tot', 'bou', '2026-12-26T15:00:00.000Z')],
    [
      ['tot', 'Tottenham Hotspur'],
      ['bou', 'AFC Bournemouth']
    ]
  )
  record.competitions = [{ id: 'premier-league' }]
  const counts = addBeinMena([record], [payload], evidence)
  assert.equal(counts['premier-league'], 17)
  assert.equal(record.fixtures[0].broadcasts.length, 17)
  assert.ok(record.fixtures[0].broadcasts.every((b) => b.name === 'beIN SPORTS EN 1'))
  assert.ok(record.fixtures[0].broadcasts.some((b) => b.country === 'MA'))
  assert.equal(record.fixtures[0].broadcasts[0].airsAt, '2026-12-26T14:45:00.000Z')
})

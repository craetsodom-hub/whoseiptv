// Coverage-gap report: quantifies, per competition and country, how many
// fixtures carry an exact (channel/service) listing, a network-only listing,
// a published airtime, or nothing at all. Used to target source work at the
// biggest verifiable gaps instead of guessing.
//
// Every competition the builder attempts. A season whose source fails
// verification is dropped rather than served stale; it must still be
// visible here as missing instead of silently absent from the report.
export const expectedCompetitions = [
  'premier-league', 'formula-1', 'mlb', 'nfl', 'mls', 'laliga', 'bundesliga',
  'serie-a', 'ligue-1', 'uefa-champions-league', 'uefa-europa-league',
  'uefa-conference-league', 'nhl', 'nba', 'mens-six-nations',
  'womens-six-nations', 'mens-ashes', 'womens-ashes', 'mens-rugby-world-cup',
  'australian-open'
]

export function coverageReport(catalog, expected = expectedCompetitions) {
  const seasonCompetition = new Map(catalog.seasons.map((s) => [s.id, s.competitionId]))
  const competitions = {}
  const countries = {}
  const destinations = {}
  let broadcasts = 0
  let exact = 0
  let networkOnly = 0
  let withAirtime = 0
  let fixturesWithBroadcast = 0
  for (const fixture of catalog.fixtures) {
    const competitionId = seasonCompetition.get(fixture.seasonId) ?? fixture.seasonId
    const row = (competitions[competitionId] ??= {
      fixtures: 0,
      withBroadcast: 0,
      broadcasts: 0,
      exact: 0,
      networkOnly: 0,
      withAirtime: 0,
      countries: {}
    })
    row.fixtures++
    if (fixture.broadcasts.length) {
      row.withBroadcast++
      fixturesWithBroadcast++
    }
    for (const broadcast of fixture.broadcasts) {
      broadcasts++
      row.broadcasts++
      const isExact = broadcast.type !== 'network'
      if (isExact) {
        exact++
        row.exact++
      } else {
        networkOnly++
        row.networkOnly++
      }
      if (broadcast.airsAt) {
        withAirtime++
        row.withAirtime++
      }
      countries[broadcast.country] = (countries[broadcast.country] ?? 0) + 1
      row.countries[broadcast.country] = (row.countries[broadcast.country] ?? 0) + 1
      const key = broadcast.country + ' ' + broadcast.name
      destinations[key] = (destinations[key] ?? 0) + 1
    }
  }
  for (const row of Object.values(competitions)) {
    row.withoutBroadcast = row.fixtures - row.withBroadcast
    row.exactPerFixture = row.fixtures ? +(row.exact / row.fixtures).toFixed(3) : 0
  }
  const gaps = Object.entries(competitions)
    .map(([competitionId, row]) => ({ competitionId, ...row }))
    .sort((a, b) => b.withoutBroadcast - a.withoutBroadcast || b.fixtures - a.fixtures)
  const present = new Set(catalog.seasons.map((s) => s.competitionId))
  return {
    generatedAt: catalog.generatedAt,
    missingCompetitions: expected.filter((id) => !present.has(id)),
    totals: {
      fixtures: catalog.fixtures.length,
      seasons: catalog.seasons.length,
      fixturesWithBroadcast,
      fixturesWithoutBroadcast: catalog.fixtures.length - fixturesWithBroadcast,
      broadcasts,
      exact,
      networkOnly,
      withAirtime,
      offers: catalog.offers?.length ?? 0,
      countriesCovered: Object.keys(countries).length
    },
    countries: Object.fromEntries(Object.entries(countries).sort((a, b) => b[1] - a[1])),
    topDestinations: Object.fromEntries(
      Object.entries(destinations)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 40)
    ),
    competitions: gaps
  }
}

export function coverageMarkdown(report) {
  const t = report.totals
  const lines = [
    '# Catalog coverage report',
    '',
    `Generated from snapshot ${report.generatedAt}.`,
    '',
    `- Fixtures: ${t.fixtures} across ${t.seasons} seasons`,
    `- Fixtures with any broadcast listing: ${t.fixturesWithBroadcast} (${t.fixturesWithoutBroadcast} with none)`,
    `- Broadcast listings: ${t.broadcasts} (${t.exact} exact channel/service, ${t.networkOnly} network-only, ${t.withAirtime} with published airtime)`,
    `- Countries covered: ${t.countriesCovered} (${Object.keys(report.countries).join(', ')})`,
    `- Verified price offers: ${t.offers}`,
    ...(report.missingCompetitions?.length
      ? [`- MISSING seasons (dropped this build, source failed verification): ${report.missingCompetitions.join(', ')}`]
      : []),
    '',
    '| Competition | Fixtures | With listing | Exact listings | Network-only | Airtimes | Countries |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |'
  ]
  for (const row of report.competitions) {
    const countries = Object.entries(row.countries)
      .sort((a, b) => b[1] - a[1])
      .map(([country, count]) => `${country}:${count}`)
      .join(' ')
    lines.push(
      `| ${row.competitionId} | ${row.fixtures} | ${row.withBroadcast} | ${row.exact} | ${row.networkOnly} | ${row.withAirtime} | ${countries} |`
    )
  }
  lines.push(
    '',
    'A fixture with no listing in a country means no exact listing was verified',
    'from an official source for that market. It is never filled by guessing a',
    'subchannel from a network rights announcement.',
    ''
  )
  return lines.join('\n')
}

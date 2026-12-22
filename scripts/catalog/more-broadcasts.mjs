import { updateMarket } from './european-leagues.mjs'
import { words } from './european-broadcasts.mjs'
import { isSupportedTerritory } from '../territories.mjs'

// Additional exact-listing sources. Every adapter is fail-closed: a listing is
// added only when the fetched official page still carries the quoted claim, or
// names the destination for that specific fixture. A network rights holder is
// never turned into a guessed subchannel.

function upsert(fixture, listing) {
  const existing = fixture.broadcasts.find(
    (b) => b.country === listing.country && b.destinationId === listing.destinationId
  )
  if (existing) Object.assign(existing, listing)
  else fixture.broadcasts.push(listing)
}

const playable = (fixture) => !['postponed', 'cancelled'].includes(fixture.startStatus)

export function normalizeTeamName(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\b(?:afc|fc|cf|sc|ac|as|ss|us|rcd|rc|cd|ud|sd|fk|sk|if|bk)\b/g, '')
    .replace(/[^a-z0-9]/g, '')
}

function fixturePair(fixture, orgs) {
  const names = ['home', 'away'].map(
    (role) => orgs.get(fixture.participants.find((p) => p.role === role)?.organizationId)
  )
  return names.some((n) => !n) ? null : names.map(normalizeTeamName).join('/')
}

// ESPN scoreboard geoBroadcasts: the same per-fixture national listings the
// domestic-league loader already trusts, applied to competitions whose
// fixtures come from another official source (Premier League, UEFA cups).
// A listing is attached only when home/away names match a fixture exactly
// after normalization and the kickoff is within 36 hours (announced picks can
// move a kickoff; the pairing itself is unique in these competitions except
// UEFA qualifiers, where the time window disambiguates the two legs).
export function addEspnGeoBroadcasts(batch, pages, evidence, sourceUrlForMonth) {
  const orgs = new Map(batch.organizations.map((row) => [row.id, row.name]))
  const byPair = new Map()
  for (const fixture of batch.fixtures) {
    const pair = fixturePair(fixture, orgs)
    if (!pair) continue
    const entries = byPair.get(pair) ?? []
    entries.push(fixture)
    byPair.set(pair, entries)
  }
  const markets = new Set()
  let added = 0
  for (const [month, page] of pages) {
    if (!Array.isArray(page?.events)) continue
    for (const event of page.events) {
      const game = event.competitions?.[0]
      const competitors = game?.competitors ?? []
      const home = competitors.find((c) => c.homeAway === 'home')?.team?.displayName
      const away = competitors.find((c) => c.homeAway === 'away')?.team?.displayName
      if (!home || !away || !game.date) continue
      const pair = [home, away].map(normalizeTeamName).join('/')
      const kickoff = Date.parse(game.date)
      let candidates = (byPair.get(pair) ?? []).filter(
        (fixture) =>
          playable(fixture) &&
          fixture.startsAt &&
          Math.abs(Date.parse(fixture.startsAt) - kickoff) <= 36 * 60 * 60 * 1000
      )
      if (candidates.length !== 1) {
        // UEFA short names differ from ESPN display names (Inter vs
        // Internazionale, Atleti vs Atlético Madrid). Fall back to a unique
        // fixture in the time window whose home and away names each share a
        // distinctive token with the ESPN names. Ambiguity means no listing.
        const tokens = (name) =>
          new Set(
            String(name)
              .normalize('NFKD')
              .replace(/\p{M}/gu, '')
              .toLowerCase()
              .split(/[^a-z0-9]+/)
              .filter((token) => token.length >= 4)
          )
        const homeTokens = tokens(home)
        const awayTokens = tokens(away)
        const shares = (a, b) => [...a].some((token) => b.has(token))
        candidates = batch.fixtures.filter((fixture) => {
          if (!playable(fixture) || !fixture.startsAt) return false
          if (Math.abs(Date.parse(fixture.startsAt) - kickoff) > 36 * 60 * 60 * 1000) return false
          const names = ['home', 'away'].map(
            (role) => orgs.get(fixture.participants.find((p) => p.role === role)?.organizationId)
          )
          return (
            names.every(Boolean) &&
            shares(homeTokens, tokens(names[0])) &&
            shares(awayTokens, tokens(names[1]))
          )
        })
      }
      if (candidates.length !== 1) continue
      const fixture = candidates[0]
      for (const row of game.geoBroadcasts ?? []) {
        const country = row.region?.toUpperCase()
        const name = row.media?.shortName
        if (
          row.market?.type !== 'National' ||
          !isSupportedTerritory(country) ||
          !name ||
          !['TV', 'STREAMING'].includes(row.type?.shortName)
        )
          continue
        const destinationId =
          'tv-' +
          country.toLowerCase() +
          '-' +
          name
            .toLowerCase()
            .replace(/\+/g, '-plus')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/-$/, '')
        if (!fixture.broadcasts.some((b) => b.country === country && b.destinationId === destinationId))
          added++
        upsert(fixture, {
          ...evidence,
          country,
          destinationId,
          name,
          type: row.type.shortName === 'STREAMING' ? 'service' : 'channel',
          kind: 'unspecified',
          airsAt: null,
          sourceUrl: sourceUrlForMonth(month)
        })
        markets.add(country)
      }
    }
  }
  for (const country of markets) {
    const month = [...pages.keys()][0]
    updateMarket(batch, country, sourceUrlForMonth(month), evidence)
  }
  return added
}

export const espnScoreboardUrl = (slug, month) =>
  'https://site.api.espn.com/apis/site/v2/sports/soccer/' +
  slug +
  '/scoreboard?dates=' +
  month +
  '&limit=300'

// Generic "every match" service: the official page must still carry the claim
// (pattern) before any fixture is listed. Used only where the service itself
// or the league states it shows every match of the competition in that
// country for the current cycle.
export function addEveryMatchService(batch, html, evidence, spec) {
  if (!html || !spec.pattern.test(words(html))) return 0
  let added = 0
  for (const fixture of batch.fixtures) {
    if (!playable(fixture)) continue
    if (spec.phases && !spec.phases.includes(fixture.phase)) continue
    if (spec.excludePhases && spec.excludePhases.includes(fixture.phase)) continue
    if (
      !fixture.broadcasts.some(
        (b) => b.country === spec.country && b.destinationId === spec.destinationId
      )
    )
      added++
    upsert(fixture, {
      ...evidence,
      country: spec.country,
      name: spec.name,
      destinationId: spec.destinationId,
      type: 'service',
      kind: 'live',
      airsAt: null,
      sourceUrl: spec.sourceUrl
    })
  }
  if (added || batch.fixtures.some((f) => f.broadcasts.some((b) => b.country === spec.country)))
    updateMarket(batch, spec.country, spec.sourceUrl, evidence)
  return added
}

// LaLiga Spain: laliga.com publishes the operator for every fixture in the
// round table (embedded __NEXT_DATA__ channels array). Channel names are
// taken verbatim; nothing is inferred from the Movistar/DAZN split.
export const laligaRoundUrl = (round) =>
  'https://www.laliga.com/laliga-easports/resultados/2026-27/jornada-' + round

export function parseLaligaRound(html) {
  const match = html?.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)
  if (!match) return []
  let data
  try {
    data = JSON.parse(match[1])
  } catch {
    return []
  }
  const rows = []
  const seen = new Set()
  const walk = (node) => {
    if (!node || typeof node !== 'object') return
    if (
      node.home_team?.name &&
      node.away_team?.name &&
      Array.isArray(node.channels) &&
      typeof node.date === 'string' &&
      /2026\/2027/.test(node.name ?? '')
    ) {
      const key = node.id ?? node.name
      if (!seen.has(key)) {
        seen.add(key)
        rows.push({
          home: node.home_team.name,
          away: node.away_team.name,
          date: node.date,
          channels: node.channels.map((c) => c?.name).filter(Boolean)
        })
      }
    }
    for (const value of Object.values(node)) walk(value)
  }
  walk(data)
  return rows
}

const laligaChannelId = (name) =>
  'tv-es-' +
  name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\+/g, '-plus')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-$/, '')

// laliga.com uses full legal club names; the catalog uses short names.
// Explicit aliases only - no fuzzy matching.
const laligaAliases = {
  'rayovallecanodemadrid': 'rayovallecano',
  'clubatleticodemadrid': 'atleticomadrid',
  'levanteuniondeportiva': 'levante',
  'valenciaclubdefutbol': 'valencia',
  'realsociedaddefutbol': 'realsociedad',
  'clubatleticoosasuna': 'osasuna',
  'espanyoldebarcelona': 'espanyol',
  'futbolclubbarcelona': 'barcelona',
  'villarrealclubdefutbol': 'villarreal',
  'sevillafutbolclub': 'sevilla',
  'realmadridclubdefutbol': 'realmadrid',
  'getafeclubdefutbol': 'getafe',
  'malagaclubdefutbol': 'malaga',
  'elcheclubdefutbol': 'elche',
  'realracingclub': 'racingsantander',
  'athleticclub': 'athleticclub',
  'realclubceltadevigo': 'celtavigo',
  'realclubdeportivodeacoruna': 'deportivo',
  'realbetisbalompie': 'realbetis',
  'deportivoalaves': 'alaves'
}
const laligaKey = (name) => {
  const normalized = normalizeTeamName(name).replace(/sad$/, '')
  return laligaAliases[normalized] ?? normalized
}

export function addLaligaSpain(batch, roundPages, evidence) {
  const orgs = new Map(batch.organizations.map((row) => [row.id, row.name]))
  const byPair = new Map()
  for (const fixture of batch.fixtures) {
    const names = ['home', 'away'].map(
      (role) => orgs.get(fixture.participants.find((p) => p.role === role)?.organizationId)
    )
    if (names.some((n) => !n)) continue
    byPair.set(names.map(laligaKey).join('/'), fixture)
  }
  let added = 0
  let listed = false
  for (const [round, html] of roundPages) {
    for (const row of parseLaligaRound(html)) {
      const fixture = byPair.get([row.home, row.away].map(laligaKey).join('/'))
      if (!fixture || !playable(fixture) || !row.channels.length) continue
      // The round page must be describing the same fixture, not a namesake:
      // dates must agree within four days (rounds move for Europe/weather).
      if (fixture.startsAt && Math.abs(Date.parse(fixture.startsAt) - Date.parse(row.date)) > 4 * 864e5)
        continue
      for (const name of row.channels) {
        const destinationId = laligaChannelId(name)
        if (!fixture.broadcasts.some((b) => b.country === 'ES' && b.destinationId === destinationId))
          added++
        upsert(fixture, {
          ...evidence,
          country: 'ES',
          name,
          destinationId,
          type: /movistar plus\+|dazn/i.test(name) ? 'service' : 'channel',
          kind: 'live',
          airsAt: null,
          sourceUrl: laligaRoundUrl(round)
        })
        listed = true
      }
    }
  }
  if (listed) updateMarket(batch, 'ES', laligaRoundUrl(1), evidence)
  return added
}

// Serie A Italy: Lega Serie A states DAZN transmits all ten matches of every
// matchday (Sky co-exclusive on three, which we do not guess per fixture).
export const serieAItalySource = 'https://www.legaseriea.it/lega-serie-a/storia'
export function addSerieAItaly(batch, html, evidence) {
  return addEveryMatchService(batch, html, evidence, {
    country: 'IT',
    name: 'DAZN',
    destinationId: 'dazn-it',
    sourceUrl: serieAItalySource,
    pattern: /trasmettere tutti i dieci incontri di giornata/i
  })
}

// Bundesliga Germany 2025/26-2028/29, DFL official split: Sky holds all
// Friday and Saturday single matches, DAZN all Sunday single matches (the
// Saturday conference is a multi-match show, not a full-match listing, so it
// is not sold as one). Midweek rounds are skipped: their split differs and
// needs the rolling TV plan. The DFL quote must still be on the page.
export const bundesligaGermanySource =
  'https://www.bundesliga-group.com/news/dfl-increases-national-media-revenue-to-eur-1-121-billion-per-season-from-2025-26/'
const berlinDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', weekday: 'short' })
export function addBundesligaGermany(batch, html, evidence) {
  const text = words(html ?? '')
  if (
    !/Sky secures the live rights to all single matches on Friday and Saturday/i.test(text) ||
    !/DAZN will broadcast the Saturday conference and all single matches on Sunday/i.test(text)
  )
    return 0
  let added = 0
  for (const fixture of batch.fixtures) {
    if (!playable(fixture) || !fixture.startsAt) continue
    const day = berlinDay.format(new Date(fixture.startsAt))
    const spec =
      day === 'Fri' || day === 'Sat'
        ? { name: 'Sky Sport Bundesliga', destinationId: 'sky-sport-bundesliga-de', type: 'channel' }
        : day === 'Sun'
          ? { name: 'DAZN', destinationId: 'dazn-de', type: 'service' }
          : null
    if (!spec) continue
    if (!fixture.broadcasts.some((b) => b.country === 'DE' && b.destinationId === spec.destinationId))
      added++
    upsert(fixture, {
      ...evidence,
      country: 'DE',
      ...spec,
      kind: 'live',
      airsAt: null,
      sourceUrl: bundesligaGermanySource
    })
  }
  if (added) updateMarket(batch, 'DE', bundesligaGermanySource, evidence)
  return added
}

// beIN Sports MENA (Arabic numbered feeds, EN 1/2 English feeds, beIN 4K):
// exact channel assignments come only from beIN's own EPG API
// (epg.bein provider rows, live flag set). The EPG window is about a week, so
// near fixtures get exact channels and distant fixtures get nothing rather
// than a guessed channel. Programme start is the airtime; the fixture must
// kick off within 90 minutes after it (pre-match build-up) and the pairing
// must match uniquely.
export const beinMenaCountries = [
  'AE', 'BH', 'DZ', 'EG', 'IQ', 'JO', 'KW', 'LB', 'LY', 'MA', 'OM', 'PS', 'QA', 'SA', 'SY', 'TN', 'YE'
]
export const beinMenaApiUrl = (offset) =>
  'https://www.beinsports.com/api/opta/tv-event?region=en-mena&limit=2000&offset=' + offset
const beinChannel = /^beIN(?: SPORTS)? (?:(?:[1-9]|10)|EN [12])$|^beIN 4K$/i
const beinCategories = {
  'English Premier League': 'premier-league',
  'Spanish League - Primera División': 'laliga',
  'UEFA Champions League': 'uefa-champions-league',
  'UEFA Europa League': 'uefa-europa-league',
  'UEFA Conference League': 'uefa-conference-league',
  'German Bundesliga': 'bundesliga',
  Bundesliga: 'bundesliga',
  'French Ligue 1': 'ligue-1',
  'Italian Serie A': 'serie-a',
  'Basketball - NBA': 'nba',
  'NFL- National Football League': 'nfl'
}
const beinTitle =
  /^(.+?)\s+(vs\.?|@)\s+(.+?)\s+-\s+(?:English Premier League|Spanish LaLiga|UEFA Champions League|UEFA Europa League|UEFA Conference League|German Bundesliga|Bundesliga|French Ligue 1|Ligue 1|Italian Serie A|Serie A|NBA Season|NFL\s*-National Football League)\b/i

export function parseBeinMenaCatalogRows(payload) {
  const rows = []
  for (const item of payload?.rows ?? []) {
    const data = item?.data
    if (item?.channel?.provider?.name !== 'epg.bein') continue
    if (item.live !== true || String(data?.Live).toLowerCase() !== 'true' || item.replay === true)
      continue
    const channel = String(item.channel.name ?? '').replace(/\s+/g, ' ').trim()
    if (!beinChannel.test(channel) || data?.ChannelName !== item.channel.name) continue
    const competitionId = beinCategories[data?.Category?.English]
    const title = String(data?.Title?.English ?? '').trim()
    const match = title.match(beinTitle)
    if (!competitionId || !match || /highlight|replay|magazine|studio/i.test(title)) continue
    const start = Date.parse(item.startDate ?? '')
    if (!Number.isFinite(start) || !String(item.startDate).endsWith('Z')) continue
    // "@" is US away-at-home notation; "vs" is home first in beIN titles.
    const [home, away] = match[2] === '@' ? [match[3], match[1]] : [match[1], match[3]]
    rows.push({
      competitionId,
      home: home.trim(),
      away: away.trim(),
      channel,
      airsAt: new Date(start).toISOString()
    })
  }
  return rows
}

export function addBeinMena(batches, payloads, evidence) {
  const rows = payloads.flatMap(parseBeinMenaCatalogRows)
  const counts = {}
  for (const batch of batches) {
    const competitionId = batch.competitions[0]?.id
    const relevant = rows.filter((row) => row.competitionId === competitionId)
    if (!relevant.length) continue
    const orgs = new Map(batch.organizations.map((row) => [row.id, row.name]))
    let added = 0
    const touched = new Set()
    for (const row of relevant) {
      const candidates = batch.fixtures.filter((fixture) => {
        if (!playable(fixture) || !fixture.startsAt) return false
        const kickoff = Date.parse(fixture.startsAt)
        const air = Date.parse(row.airsAt)
        if (kickoff < air - 15 * 60_000 || kickoff > air + 90 * 60_000) return false
        const names = ['home', 'away'].map(
          (role) => orgs.get(fixture.participants.find((p) => p.role === role)?.organizationId)
        )
        return (
          names.every(Boolean) &&
          normalizeTeamName(names[0]) === normalizeTeamName(row.home) &&
          normalizeTeamName(names[1]) === normalizeTeamName(row.away)
        )
      })
      if (candidates.length !== 1) continue
      const fixture = candidates[0]
      for (const country of beinMenaCountries) {
        const destinationId =
          'tv-' +
          country.toLowerCase() +
          '-' +
          row.channel
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/-$/, '')
        if (!fixture.broadcasts.some((b) => b.country === country && b.destinationId === destinationId))
          added++
        upsert(fixture, {
          ...evidence,
          country,
          name: row.channel,
          destinationId,
          type: 'channel',
          kind: 'live',
          airsAt: row.airsAt,
          sourceUrl: beinMenaApiUrl(0)
        })
        touched.add(country)
      }
    }
    for (const country of touched) updateMarket(batch, country, beinMenaApiUrl(0), evidence)
    if (added) counts[competitionId] = added
  }
  return counts
}

// Verified "every match" services, checked 2026-12-22 against the official
// pages below. The build re-fetches each page and the regex must still match
// the quoted claim, otherwise no listing is added (fail-closed). UEFA specs
// exclude qualifying rounds, whose rights are sold separately.
const daznEsMulti =
  'https://www.dazn.com/es-ES/news/futbol/dazn-emitira-ligue-1-mcdonalds-espana-partidos-lens-vs-psg-gratis-como-ver-cinco-grandes-ligas-sola-plataforma/1ic78mf13t6l610a20rcr7retp'
const daznDeSunday =
  'https://www.dazn.com/de-DE/news/fussball/fussball-heute-live-tv-live-stream-uebertragungen-sonntag-6-12/1ng1q4vzwv9tn1iwmw7m3dtm9f'
export const everyMatchSpecs = {
  'premier-league': [
    { country: 'ES', name: 'DAZN', destinationId: 'dazn-es',
      sourceUrl: 'https://www.dazn.com/es-ES/news/fútbol/arsenal-hoy-donde-ver-online-gratis-cuando-juega-hora-y-proximo-partido-en-la-premier-league/hy9mykbd5421db83mq2hlro9',
      pattern: /Todos los partidos de la Premier League en España están disponibles en DAZN/i },
    { country: 'IT', name: 'NOW', destinationId: 'now-it',
      sourceUrl: 'https://www.nowtv.it/sport/calcio/premier-league',
      pattern: /Tutta la Premier League 2026\/2027 in streaming solo su NOW/i },
    { country: 'DE', name: 'WOW', destinationId: 'wow-de',
      sourceUrl: 'https://www.wowtv.de/live-sport/premier-league',
      pattern: /Alle 380 Spiele der Premier League live/i },
    { country: 'FR', name: 'CANAL+', destinationId: 'canal-plus-fr',
      sourceUrl: 'https://www.canalplusgroup.com/en/press/renewal-of-premier-league-rights-until-2028-1',
      pattern: /380 matches per season\. In France, all these matches can be followed exclusively on the CANA\s?L\s?\+/i },
    { country: 'PT', name: 'DAZN', destinationId: 'dazn-pt',
      sourceUrl: 'https://www.dazn.com/pt-PT/news/futebol/calendario-da-premier-league-202627-todas-as-datas-jornadas-e-jogos-entre-big-6/j0h27sw78uxc1v6ivse87j6z5',
      pattern: /todos os 380 jogos em directo e exclusivo na DAZN/i },
    { country: 'CA', name: 'Fubo', destinationId: 'fubo-ca',
      sourceUrl: 'https://www.fubo.tv/news/canada/how-to-watch-premier-league-canada',
      pattern: /all 380 Premier League fixtures this season/i }
  ],
  laliga: [
    { country: 'DE', name: 'DAZN', destinationId: 'dazn-de',
      sourceUrl: 'https://www.dazn.com/de-DE/news/fussball/livestream-real-madrid-osasuna-live-sehen/ikuluy1mxy7u14qdu2joho1eo',
      pattern: /Sämtliche 380 Partien einer LaLiga-Saison bekommt Ihr bei DAZN live/i },
    { country: 'IT', name: 'DAZN', destinationId: 'dazn-it',
      sourceUrl: 'https://www.dazn.com/it-IT/news/altro/cosa-vedere-su-dazn/16lh69273e0tr1cnfyysq24ajp',
      pattern: /tutte le 380 partite del campionato spagnolo/i }
  ],
  'serie-a': [
    { country: 'DE', name: 'DAZN', destinationId: 'dazn-de', sourceUrl: daznDeSunday,
      pattern: /DAZN überträgt alle Saisonspiele live/i },
    { country: 'ES', name: 'DAZN', destinationId: 'dazn-es', sourceUrl: daznEsMulti,
      pattern: /todos los choques de la Premier League, Serie A, Bundesliga/i }
  ],
  bundesliga: [
    { country: 'ES', name: 'DAZN', destinationId: 'dazn-es', sourceUrl: daznEsMulti,
      pattern: /todos los choques de la Premier League, Serie A, Bundesliga/i }
  ],
  'ligue-1': [
    { country: 'ES', name: 'DAZN', destinationId: 'dazn-es', sourceUrl: daznEsMulti,
      pattern: /los aficionados de la Ligue 1 en España podrán disfrutar de todos los partidos/i },
    { country: 'DE', name: 'DAZN', destinationId: 'dazn-de', sourceUrl: daznDeSunday,
      pattern: /jedes einzelne Saisonspiel der Ligue 1 live/i }
  ],
  'uefa-europa-league': [
    { country: 'GB', name: 'TNT Sports', destinationId: 'tnt-sports-gb',
      sourceUrl: 'https://www.discoveryplus.com/gb/en/watch-tnt-sports-on-discoveryplus',
      pattern: /every Europa League and Conference League fixture/i, excludePhases: ['QUALIFYING'] },
    { country: 'IT', name: 'NOW', destinationId: 'now-it',
      sourceUrl: 'https://www.nowtv.it/sport/calcio',
      pattern: /Tutte le partite in esclusiva streaming/i, excludePhases: ['QUALIFYING'] },
    { country: 'NL', name: 'Ziggo Sport', destinationId: 'ziggo-sport-nl',
      sourceUrl: 'https://www.ziggosport.nl/uel/',
      pattern: /Alle wedstrijden zie je met een Ziggo Sport Totaal/i, excludePhases: ['QUALIFYING'] },
    { country: 'AU', name: 'Stan Sport', destinationId: 'stan-sport-au',
      sourceUrl: 'https://www.stan.com.au/watch/sport/football',
      pattern: /every game of the Premier League, UEFA Champions League, UEFA Europa League, UEFA Conference League/i,
      excludePhases: ['QUALIFYING'] }
  ],
  'uefa-conference-league': [
    { country: 'GB', name: 'TNT Sports', destinationId: 'tnt-sports-gb',
      sourceUrl: 'https://www.discoveryplus.com/gb/en/watch-tnt-sports-on-discoveryplus',
      pattern: /every Europa League and Conference League fixture/i, excludePhases: ['QUALIFYING'] },
    { country: 'IT', name: 'NOW', destinationId: 'now-it',
      sourceUrl: 'https://www.nowtv.it/sport/calcio',
      pattern: /Tutte le partite in esclusiva streaming/i, excludePhases: ['QUALIFYING'] },
    { country: 'NL', name: 'Ziggo Sport', destinationId: 'ziggo-sport-nl',
      sourceUrl: 'https://www.ziggosport.nl/uel/',
      pattern: /Alle wedstrijden zie je met een Ziggo Sport Totaal/i, excludePhases: ['QUALIFYING'] },
    { country: 'AU', name: 'Stan Sport', destinationId: 'stan-sport-au',
      sourceUrl: 'https://www.stan.com.au/watch/sport/football',
      pattern: /every game of the Premier League, UEFA Champions League, UEFA Europa League, UEFA Conference League/i,
      excludePhases: ['QUALIFYING'] }
  ],
  'uefa-champions-league': [
    { country: 'NL', name: 'Ziggo Sport', destinationId: 'ziggo-sport-nl',
      sourceUrl: 'https://www.ziggosport.nl/ucl/',
      pattern: /Alle wedstrijden zie je met een Ziggo Sport Totaal/i, excludePhases: ['QUALIFYING'] },
    { country: 'AU', name: 'Stan Sport', destinationId: 'stan-sport-au',
      sourceUrl: 'https://www.stan.com.au/watch/sport/football',
      pattern: /every game of the Premier League, UEFA Champions League, UEFA Europa League, UEFA Conference League/i,
      excludePhases: ['QUALIFYING'] }
  ]
}

export function addEveryMatchSpecs(batch, pagesByUrl, evidence) {
  const specs = everyMatchSpecs[batch.competitions[0]?.id] ?? []
  const counts = {}
  for (const spec of specs) {
    const added = addEveryMatchService(batch, pagesByUrl.get(spec.sourceUrl) ?? '', evidence, spec)
    if (added) counts[spec.country + ' ' + spec.name] = added
  }
  return counts
}

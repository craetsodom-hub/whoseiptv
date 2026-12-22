import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { isDeepStrictEqual, promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { parseSkyFixtureSchedule, SKY_PREMIER_LEAGUE_URL } from './broadcast/sky-fixtures.mjs'
import { indexCatalog } from './catalog/model.mjs'
import {
  ashes, australianOpen, nba, nbaPrimeOffers, parseAshes, parseAustralianOpen, parseNbaEspnSeason, parseNbaSeason, parseSixNations, sixNations
} from './catalog/season-expansion.mjs'
import {
  addFormulaOneUkListings, addFormulaOneUsListings, addPremierLeagueTelevision, applyLivePremierLeagueTimes,
  applyCompletedPremierLeagueResults, applyPremierLeagueAmendments, applyPremierLeagueFinalDay, formulaOne, formulaOneRaceUrls, parseFormulaOneSeason, parseFormulaOneUsPrices, parsePremierLeague, parseSportsPrices,
  premierLeague, premierLeagueConflicts, resolvePremierLeagueConflict, sportsEntitlementsUrl, sportsPricingUrl
} from './catalog/sources.mjs'

import { usSubscriptionPages, addUsStorePlans, localPlanSources, addFrenchPlans, addUnlimitedPlans, addCanadianHockeyPlans, addFreeBundesliga, bundesligaFreeSource, fandangoBundesligaSource } from './catalog/local-plans.mjs'
import { addClassicAirings, classicAnnouncement, loadMlbSeason, loadNflSeason } from './catalog/us-leagues.mjs'
import { addLaLigaViewing, addStanViewing, footballViewing, addMlsViewing, appleMlsPage, mlsMarkets } from './catalog/european-broadcasts.mjs'
import { domesticLeagues, europeanCups, loadDomesticLeague, loadEuropeanCup } from './catalog/european-leagues.mjs'
import { addLeaguePassMarket, confirmsInternationalLeaguePass, leaguePassMarkets, leaguePassSources } from './catalog/nba-league-pass.mjs'
import { parseRugbyWorldCup, rugbyWorldCup } from './catalog/rugby-world-cup.mjs'
import { loadNhlSeason, nhlPrimeOffers, nhlPrimePricing, nhlPrimeRights } from './catalog/nhl.mjs'
import {
  addBeinMena, addBundesligaGermany, addEspnGeoBroadcasts, addEveryMatchSpecs, addLaligaSpain, addSerieAItaly,
  everyMatchSpecs,
  beinMenaApiUrl, bundesligaGermanySource, espnScoreboardUrl, laligaRoundUrl, serieAItalySource
} from './catalog/more-broadcasts.mjs'

const exec = promisify(execFile)
const MAX_BYTES = 8 * 1024 * 1024
const ONE_DAY_MS = 24 * 60 * 60 * 1000
const timesOnly = process.env.CATALOG_TIMES_ONLY === '1'

async function fetchText(url, maxBytes = MAX_BYTES, headers = {}) {
  let response
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) })
  } catch {
    const requestHeaders = Object.entries(headers).flatMap(([name, value]) => ['--header', `${name}: ${value}`])
    const { stdout } = await exec('curl', ['--fail', '--location', '--silent', '--show-error', '--compressed',
      '--max-time', '30', '--max-filesize', String(maxBytes), ...requestHeaders, url], { maxBuffer: maxBytes })
    if (!stdout) throw new Error(`Empty response from ${url}`)
    return stdout
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) throw new Error(`Response too large from ${url}`)
    chunks.push(chunk)
  }
  if (bytes === 0) throw new Error(`Empty response from ${url}`)
  return Buffer.concat(chunks).toString('utf8')
}

const json = async url => JSON.parse(await fetchText(url))

function verificationTimes() {
  const time = Date.now()
  return { verifiedAt: new Date(time).toISOString(), validUntil: new Date(time + ONE_DAY_MS).toISOString() }
}

async function loadPremierLeague() {
  const [html, roster] = await Promise.all([fetchText(premierLeague.fixtures), json(premierLeague.roster)])
  const batch = parsePremierLeague(html, roster, verificationTimes())
  const conflicts = premierLeagueConflicts(batch.fixtures)
  const months = new Set(conflicts.flat().map(fixture => fixture.date.slice(0, 7).replace('-', '')))
  const scoreboards = new Map()
  for (const month of months) {
    const scoreboard = await json(`${premierLeague.scoreboard}?dates=${month}&limit=300`)
    if (!scoreboard.leagues?.some(league => league.slug === 'eng.1')) throw new Error('Unexpected fixture cross-check response')
    scoreboards.set(month, scoreboard)
  }
  const logoMonth = '202608'
  const logoUrl = `${premierLeague.scoreboard}?dates=${logoMonth}&limit=300`
  const logoPage = scoreboards.get(logoMonth) ?? await json(logoUrl)
  const logo = logoPage.leagues?.find(league => league.slug === 'eng.1')?.logos
    ?.find(asset => asset.rel?.includes('default'))?.href
  if (!/^https:\/\/a\.espncdn\.com\/i\/leaguelogos\//.test(logo ?? '')) {
    throw new Error('Missing verified competition logo')
  }
  batch.competitions[0].logo = { url: logo, sourceUrl: logoUrl }
  batch.organizations[0].logo = batch.competitions[0].logo
  const resolved = new Map(conflicts.map(rows => [rows[0].id, resolvePremierLeagueConflict(rows, scoreboards)]))
  batch.fixtures = [...new Map(batch.fixtures.map(row => [row.id, resolved.get(row.id) ?? row])).values()]
  try {
    const updates = await fetchText(premierLeague.januaryAmendments)
    const amended = parsePremierLeague(updates, roster, verificationTimes(), premierLeague.januaryAmendments)
    if (amended.fixtures.length !== 30) throw new Error('Incomplete published matchweek amendment')
    applyPremierLeagueAmendments(batch, amended.fixtures)
  } catch (error) {
    console.error(`January fixture amendments could not be applied. ${error.message}`)
  }
  try {
    applyPremierLeagueFinalDay(batch, await fetchText(premierLeague.seasonAnnouncement))
  } catch (error) {
    console.error(`Final-day kickoff could not be verified. ${error.message}`)
  }
  const playedMonths = new Set(batch.fixtures
    .filter(row => row.startStatus !== 'scheduled' && Date.parse(row.date) < Date.now())
    .map(row => row.date.slice(0, 7).replace('-', '')))
  if (!scoreboards.has(logoMonth)) scoreboards.set(logoMonth, logoPage)
  for (const month of playedMonths) {
    if (scoreboards.has(month)) continue
    try {
      scoreboards.set(month, await json(`${premierLeague.scoreboard}?dates=${month}&limit=300`))
    } catch (error) {
      console.error(`Historical kickoff verification skipped for ${month}. ${error.message}`)
    }
  }
  applyCompletedPremierLeagueResults(batch, scoreboards)
  batch.seasons[0].timeSyncUnavailable = true
  try {
    const listings = await optionalPage(SKY_PREMIER_LEAGUE_URL)
    const [games, teams] = await Promise.allSettled([json(premierLeague.liveFixtures), json(premierLeague.liveTeams)])
    if (games.status === 'fulfilled' && teams.status === 'fulfilled') {
      const evidence = verificationTimes()
      applyLivePremierLeagueTimes(batch, games.value, teams.value, parseSkyFixtureSchedule(listings, {}, new Date(evidence.verifiedAt)), evidence)
      delete batch.seasons[0].timeSyncUnavailable
    } else {
      console.error('Live Premier League schedule unavailable. Existing time confirmations retain their original expiry.')
    }
    addPremierLeagueTelevision(batch, listings, verificationTimes())
  } catch (error) {
    console.error(`Channel airtimes are unavailable for this refresh. ${error.message}`)
  }
  batch.seasons[0].markets[0].expectedListedFixtureIds = batch.fixtures
    .filter(fixture => fixture.broadcasts.length).map(fixture => fixture.id)
  return batch
}

async function loadFormulaOne() {
  const [calendar, broadcasters] = await Promise.all([fetchText(formulaOne.calendar),
    timesOnly ? '' : fetchText(formulaOne.broadcasters)])
  const urls = formulaOneRaceUrls(calendar)
  const pages = new Map()
  for (let offset = 0; offset < urls.length; offset += 4) {
    const group = await Promise.all(urls.slice(offset, offset + 4).map(async url => [url, await fetchText(url)]))
    for (const [url, html] of group) pages.set(url, html)
  }
  const season = parseFormulaOneSeason(calendar, pages, broadcasters, verificationTimes())
  if (timesOnly) return season
  const schedules = await Promise.allSettled([formulaOne.ukListings, formulaOne.ukFinaleListings]
    .map(async url => [url, await fetchText(url)]))
  addFormulaOneUkListings(season, schedules.filter(result => result.status === 'fulfilled').map(result => result.value),
    verificationTimes())
  for (const result of schedules) {
    if (result.status === 'rejected') console.error(`Racing TV listings could not be verified. ${result.reason.message}`)
  }
  try {
    addFormulaOneUsListings(season, await fetchText(formulaOne.usListings, 32 * 1024 * 1024), verificationTimes())
  } catch (error) {
    console.error(`US racing TV listings could not be verified. ${error.message}`)
  }
  return season
}

async function optionalPage(url) {
  try {
    return await fetchText(url)
  } catch (error) {
    console.error(`Supplemental data unavailable for ${url}. ${error.message}`)
    return ''
  }
}

async function loadLeaguePassArticle(sourceUrl) {
  const id = new URL(sourceUrl).pathname.match(/\/articles\/(\d+)-/)?.[1]
  const contentUrl = 'https://nbasupportcenter.zendesk.com/api/v2/help_center/en-us/articles/' + id + '.json'
  try {
    const { article } = await json(contentUrl)
    if (article?.html_url === sourceUrl && article.id === Number(id) && typeof article.body === 'string') {
      return article.body
    }
  } catch {
    // The public help page and its official article API carry the same content.
  }
  return optionalPage(sourceUrl)
}

async function loadAdditionalSeasons() {
  const sources = [
    ['MLB', async () => {
      const batch = await loadMlbSeason(json, verificationTimes())
      if (!timesOnly) addClassicAirings(batch, await optionalPage(classicAnnouncement), verificationTimes())
      return [batch]
    }],
    ['NFL', async () => [await loadNflSeason(json, verificationTimes())]],
    ...domesticLeagues.map(league => [league.name, async () => [await loadDomesticLeague(league, json, verificationTimes())]]),
    ...europeanCups.map(cup => [cup.id, async () => [await loadEuropeanCup(cup, json, verificationTimes())]]),
    ['NHL', async () => {
      const [batch, pricing, rights] = await Promise.all([loadNhlSeason(json, verificationTimes()),
        timesOnly ? '' : optionalPage(nhlPrimePricing), timesOnly ? '' : optionalPage(nhlPrimeRights)])
      batch.offers = nhlPrimeOffers(batch.fixtures, pricing, rights, verificationTimes())
      return [batch]
    }],
    ['NBA', async () => {
      const [announcement, pricing] = await Promise.all([fetchText(nba.announcement), timesOnly ? '' : optionalPage(nba.primePricing)])
      const errors = []
      for (const url of [nba.scheduleCdn, nba.schedule]) {
        try {
          const schedule = await fetchText(url, MAX_BYTES, { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.nba.com/' })
          const batch = parseNbaSeason(JSON.parse(schedule), announcement, verificationTimes(), url)
          batch.offers = nbaPrimeOffers(batch, pricing, verificationTimes())
          return [batch]
        } catch (error) {
          errors.push(error.message)
        }
      }
      // Both NBA endpoints refused (CDN 403, stats timeout). Fall back to
      // ESPN's per-fixture scoreboard rather than dropping the whole season;
      // the parser reconciles the full 1,230-game inventory or throws.
      try {
        const pages = new Map()
        for (let offset = 0; offset < nba.espnMonths.length; offset += 3) {
          const group = nba.espnMonths.slice(offset, offset + 3)
          const fetched = await Promise.all(group.map(month => json(nba.espnScoreboard(month))))
          group.forEach((month, index) => pages.set(month, fetched[index]))
        }
        const batch = parseNbaEspnSeason(pages, announcement, verificationTimes())
        batch.offers = nbaPrimeOffers(batch, pricing, verificationTimes())
        console.error(`NBA schedule endpoints unavailable (${errors.join(' / ')}); ` +
          `used ESPN scoreboard fallback with ${batch.fixtures.length} fixtures.`)
        return [batch]
      } catch (error) {
        errors.push('ESPN fallback: ' + error.message)
      }
      throw new Error(errors.join(' / '))
    }],
    ...Object.values(sixNations).map(edition => [edition.name, async () => {
      const [fixtures, rights] = await Promise.all([fetchText(edition.fixtures), optionalPage(edition.rights)])
      return [parseSixNations(edition, fixtures, rights, verificationTimes())]
    }]),
    ['The Ashes', async () => {
      const [fixtures, broadcasts, organizer] = await Promise.all([
        fetchText(ashes.fixtures), optionalPage(ashes.broadcasts), optionalPage(ashes.australia)
      ])
      return parseAshes(fixtures, broadcasts, organizer, verificationTimes())
    }],
    ['Men’s Rugby World Cup', async () => {
      const viewing = timesOnly ? {} : Object.fromEntries(await Promise.all(
        ['stan', 'stanPrices', 'itv', 'tf1', 'paramount'].map(async key => [key, await optionalPage(rugbyWorldCup[key])])))
      return [parseRugbyWorldCup(await json(rugbyWorldCup.schedule), verificationTimes(), viewing)]
    }],
    ['Australian Open', async () => {
      const [dates, organizer, rights] = await Promise.all([
        fetchText(australianOpen.dates), timesOnly ? '' : optionalPage(australianOpen.organizer),
        timesOnly ? '' : optionalPage(australianOpen.rights)
      ])
      return [parseAustralianOpen(dates, organizer, rights, verificationTimes(), { datesOnly: timesOnly })]
    }]
  ]
  const results = await Promise.allSettled(sources.map(([, load]) => load()))
  return results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return result.value
    console.error(`${sources[index][0]} coverage unavailable for this refresh. ${result.reason.message}`)
    return []
  })
}

async function writeSnapshot(catalogPath, catalog) {
  await mkdir(dirname(catalogPath), { recursive: true })
  const temporary = `${catalogPath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, `${JSON.stringify(catalog, null, 2)}\n`, { flag: 'wx' })
    await rename(temporary, catalogPath)
  } finally {
    await rm(temporary, { force: true })
  }
}

const [output = '.season-catalog/catalog.json', ...inputPaths] = process.argv.slice(2)
async function loadSeason(load) {
  try {
    return await load()
  } catch (error) {
    if (!timesOnly) throw error
    console.error(`Time sync could not refresh ${load.name}: ${error.message}`)
    return null
  }
}
const [football, racing, expanded, ...additional] = await Promise.all([
  loadSeason(loadPremierLeague), loadSeason(loadFormulaOne), loadAdditionalSeasons(),
  ...inputPaths.map(async path => JSON.parse(await readFile(path, 'utf8')))
])
let offers = []
try {
  const [pricing, entitlements] = await Promise.all([
    fetchText(sportsPricingUrl),
    fetchText(sportsEntitlementsUrl).catch(error => {
      console.error(`Additional viewing plan entitlements could not be verified. ${error.message}`)
      return ''
    })
  ])
  offers = parseSportsPrices(pricing, verificationTimes(), entitlements)
} catch (error) {
  console.error(`The current subscription price check failed. ${error.message}`)
  try {
    const previous = indexCatalog(JSON.parse(await readFile(process.env.CATALOG_PREVIOUS_PATH ?? output, 'utf8')))
    offers = [...previous.offers.values()].filter(offer =>
      offer.sourceUrl === sportsPricingUrl && Date.parse(offer.validUntil) > Date.now())
  } catch {
    // An earlier snapshot is optional. Expired prices are never renewed here.
  }
}
if (racing?.seasons[0].markets.some(market => market.country === 'US' && market.expectedListedFixtureIds.length)) {
  try {
    const [pricing, entitlements] = await Promise.all([
      fetchText(formulaOne.usPricing), fetchText(formulaOne.usEntitlements)
    ])
    offers.push(...parseFormulaOneUsPrices(pricing, entitlements, verificationTimes(), racing.fixtures))
  } catch (error) {
    console.error(`US racing subscription pricing could not be verified. ${error.message}`)
  }
}
const batches = [football, racing, ...expanded, ...additional].filter(Boolean)
if (!timesOnly) {
  const nbaBatch = expanded.find(batch => batch.competitions[0].id === 'nba')
  if (nbaBatch) {
    const [availability, blackouts] = await Promise.all([
      loadLeaguePassArticle(leaguePassSources.availability), loadLeaguePassArticle(leaguePassSources.blackouts)
    ])
    if (confirmsInternationalLeaguePass(availability, blackouts)) {
      const markets = Object.keys(leaguePassMarkets)
      let listings = 0
      for (let offset = 0; offset < markets.length; offset += 6) {
        const pages = await Promise.all(markets.slice(offset, offset + 6)
          .map(async country => [country, await optionalPage(leaguePassSources.store(country))]))
        for (const [country, html] of pages) listings += addLeaguePassMarket(nbaBatch, country, html, verificationTimes())
      }
      console.log(`Verified ${listings} priced international NBA League Pass game listings.`)
    } else {
      console.error('International NBA League Pass coverage and blackout terms could not be verified.')
    }
  }
  const mls = batches.find(batch => batch.competitions.some(c => c.id === 'mls'))
  if (mls) {
    const pages = await Promise.all(Object.keys(mlsMarkets).map(async country => [country, await optionalPage(appleMlsPage(country))]))
    for (const [country, html] of pages) addMlsViewing(mls, country, html, verificationTimes())
  }
  const [espnPrices, unlimited, frenchPlans, canadianHockey] = await Promise.all(
    [footballViewing.espnPrice, localPlanSources.unlimited, localPlanSources.france, localPlanSources.canada].map(optionalPage))
  const laliga = batches.find(b => b.competitions.some(c => c.id === 'laliga'))
  if (laliga) {
    const keys = ['espnAccess','france','disneyPrice']
    const pages = Object.fromEntries(await Promise.all(keys.map(async k => [k, await optionalPage(footballViewing[k])])))
    addLaLigaViewing(laliga,{...pages,espnPrice:espnPrices},verificationTimes())
  }
  for (const batch of [football, racing, ...expanded].filter(Boolean)) {
    addFrenchPlans(batch, frenchPlans, verificationTimes())
    addUnlimitedPlans(batch, espnPrices, unlimited, footballViewing.espnPrice, verificationTimes())
    if (batch.competitions[0].id === 'nhl') addCanadianHockeyPlans(batch, canadianHockey, verificationTimes())
  }
  const [serieRights, paramountStore, peacockStore] = await Promise.all(
    [usSubscriptionPages.serieA, usSubscriptionPages.paramountStore, usSubscriptionPages.peacockStore].map(optionalPage))
  for (const batch of expanded) {
    const id = batch.competitions[0].id
    if (id === 'serie-a') addUsStorePlans(batch, paramountStore, serieRights, verificationTimes())
    if (id === 'nba') addUsStorePlans(batch, peacockStore, '', verificationTimes())
  }
  const bundesliga = expanded.find(batch => batch.competitions[0].id === 'bundesliga')
  if (bundesliga) {
    addFreeBundesliga(bundesliga, await optionalPage(fandangoBundesligaSource), verificationTimes(), fandangoBundesligaSource)
    if (!bundesliga.offers?.some(offer => offer.id === 'us-bundesliga-fandango-free')) {
      addFreeBundesliga(bundesliga, await optionalPage(bundesligaFreeSource), verificationTimes())
    }
  }
  // Exact listings from additional official sources, all fail-closed:
  // ESPN per-fixture national listings for the Premier League and UEFA cups,
  // LaLiga's own operator table for Spain, DAZN Italy for Serie A, and the
  // DFL Friday/Saturday/Sunday split for Germany.
  const espnMonths = ['202607','202608','202609','202610','202611','202612','202701','202702','202703','202704','202705','202706']
  const espnTargets = [
    [football, 'eng.1'],
    ...europeanCups.map(cup => [expanded.find(b => b.competitions[0].id === cup.id),
      { 'uefa-champions-league': 'uefa.champions', 'uefa-europa-league': 'uefa.europa',
        'uefa-conference-league': 'uefa.europa.conf' }[cup.id]])
  ].filter(([batch]) => batch)
  await Promise.all(espnTargets.map(async ([batch, slug]) => {
    const pages = new Map()
    for (let i = 0; i < espnMonths.length; i += 4) {
      const group = espnMonths.slice(i, i + 4)
      const results = await Promise.allSettled(group.map(month => json(espnScoreboardUrl(slug, month))))
      results.forEach((result, j) => { if (result.status === 'fulfilled') pages.set(group[j], result.value) })
    }
    const added = addEspnGeoBroadcasts(batch, pages, verificationTimes(), month => espnScoreboardUrl(slug, month))
    console.log(`Verified ${added} ESPN national listings for ${batch.competitions[0].id}.`)
  }))
  if (laliga) {
    const roundPages = new Map()
    for (let round = 1; round <= 38; round += 6) {
      const group = Array.from({ length: Math.min(6, 39 - round) }, (_, i) => round + i)
      const results = await Promise.allSettled(group.map(r => fetchText(laligaRoundUrl(r))))
      results.forEach((result, j) => { if (result.status === 'fulfilled') roundPages.set(group[j], result.value) })
    }
    console.log(`Verified ${addLaligaSpain(laliga, roundPages, verificationTimes())} LaLiga Spain operator listings.`)
  }
  const serieA = expanded.find(batch => batch.competitions[0].id === 'serie-a')
  if (serieA) console.log(`Verified ${addSerieAItaly(serieA, await optionalPage(serieAItalySource), verificationTimes())} Serie A Italy DAZN listings.`)
  if (bundesliga) console.log(`Verified ${addBundesligaGermany(bundesliga, await optionalPage(bundesligaGermanySource), verificationTimes())} Bundesliga Germany listings.`)
  // beIN Sports MENA exact channels (Arabic numbered + EN feeds) from beIN's
  // own EPG. Window is about a week; distant fixtures stay unlisted.
  try {
    const payloads = []
    for (let offset = 0; ; offset += 2000) {
      const payload = JSON.parse(await fetchText(beinMenaApiUrl(offset), 32 * 1024 * 1024))
      payloads.push(payload)
      if (!Array.isArray(payload.rows) || payload.rows.length < 2000 || offset >= 8000) break
    }
    const counts = addBeinMena(batches, payloads, verificationTimes())
    console.log('Verified beIN MENA exact-channel listings:', JSON.stringify(counts))
  } catch (error) {
    console.error(`beIN MENA listings unavailable. ${error.message}`)
  }
  // Verified every-match services (DAZN/NOW/WOW/CANAL+/Fubo/TNT/Ziggo/Stan).
  const specUrls = [...new Set(Object.values(everyMatchSpecs).flat().map(spec => spec.sourceUrl))]
  const specPages = new Map(await Promise.all(specUrls.map(async url => [url, await optionalPage(url)])))
  for (const batch of batches) {
    const counts = addEveryMatchSpecs(batch, specPages, verificationTimes())
    if (Object.keys(counts).length)
      console.log(`Verified every-match listings for ${batch.competitions[0].id}:`, JSON.stringify(counts))
  }
  const stanPricing = await optionalPage(footballViewing.stanPrice)
  await Promise.all(batches.filter(b => ['premier-league', ...europeanCups.map(c => c.id)].includes(b.competitions[0]?.id)).map(async b => {
    const html = await optionalPage(footballViewing.stan(b.competitions[0].id))
    addStanViewing(b,html,stanPricing,verificationTimes())
  }))
}
if (!football || !racing) offers = []

function combineEntities(rows) {
  const entities = new Map()
  for (const row of rows) {
    if (entities.has(row.id) && !isDeepStrictEqual(entities.get(row.id), row)) {
      throw new Error(`Conflicting entity data for ${row.id}`)
    }
    entities.set(row.id, row)
  }
  return [...entities.values()]
}
const catalog = {
  schemaVersion: 1, generatedAt: new Date().toISOString(),
  competitions: combineEntities(batches.flatMap(batch => batch.competitions)),
  organizations: combineEntities(batches.flatMap(batch => batch.organizations)),
  seasons: batches.flatMap(batch => batch.seasons),
  fixtures: batches.flatMap(batch => batch.fixtures),
  competitionInventory: additional.flatMap(batch => batch.competitionInventory ?? []),
  offers: [...offers, ...batches.flatMap(batch => batch.offers ?? [])]
}
const { fixtures, seasons } = indexCatalog(catalog)
await writeSnapshot(resolve(output), catalog)
console.log(`Published ${fixtures.size} fixture and session records across ${seasons.size} seasons, with ${catalog.offers.length} verified price records.`)

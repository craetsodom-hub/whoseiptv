import { words } from './european-broadcasts.mjs'

const euroMarkets = ['AT', 'BE', 'DE', 'ES', 'FI', 'FR', 'GR', 'IE', 'IT', 'NL', 'PT']

// Storefront currency markers keep a redirected or wrong-region listing from
// being accepted as a local price. Only the named international plan is used.
export const leaguePassMarkets = {
  ...Object.fromEntries(euroMarkets.map(country => [country, ['EUR', '€']])),
  AU: ['AUD', '$'], BR: ['BRL', 'R$'], CH: ['CHF', 'CHF'], CZ: ['CZK', 'Kč'],
  DK: ['DKK', 'kr'], GB: ['GBP', '£'], JP: ['JPY', '¥'], KR: ['KRW', '₩'],
  MX: ['MXN', '$'], NO: ['NOK', 'kr'], NZ: ['NZD', '$'], PL: ['PLN', 'zł'],
  SE: ['SEK', 'kr'], SG: ['SGD', 'S$'], ZA: ['ZAR', 'R']
}

export const leaguePassSources = {
  availability: 'https://support.watch.nba.com/hc/en-us/articles/115000586473-Global-NBA-League-Pass-Availability',
  blackouts: 'https://support.watch.nba.com/hc/en-us/articles/115002481154-League-Pass-Blackout-Guide',
  store: country => 'https://apps.apple.com/' + country.toLowerCase() + '/app/id484672289'
}

export function confirmsInternationalLeaguePass(availability, blackouts) {
  return /League Pass is not available in Belarus, China, Cuba, Iran, North Korea, Russia, Syria, and Ukraine/i
    .test(words(availability)) &&
    /Blackouts apply in the United States and Canada while every NBA game is available live with League Pass in other countries/i
      .test(words(blackouts))
}

function monthlyPrice(country, html) {
  const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
  if (!canonical?.startsWith('https://apps.apple.com/' + country.toLowerCase() + '/app/') ||
      !canonical.endsWith('/id484672289') || !html.includes('NBA MEDIA VENTURES, LLC')) return null
  const prices = new Set([...html.matchAll(/<span>International LP Monthly<\/span>\s*<span>([^<]+)<\/span>/g)]
    .map(([, price]) => price.normalize('NFKC').replace(/\s+/g, '')))
  if (prices.size !== 1) return null
  const [currency, marker] = leaguePassMarkets[country]
  const [listed] = prices
  const amount = listed.startsWith(marker) ? listed.slice(marker.length) :
    listed.endsWith(marker) ? listed.slice(0, -marker.length) : ''
  if (['JPY', 'KRW'].includes(currency)) {
    return /^\d{1,3}(?:,\d{3})+$|^\d{1,7}$/.test(amount) ? Number(amount.replaceAll(',', '')) : null
  }
  const decimal = amount.match(/^(\d{1,6})[.,](\d{2})$/)
  return decimal ? Number(decimal[1]) * 100 + Number(decimal[2]) : null
}

export function addLeaguePassMarket(batch, country, html, evidence) {
  if (!Object.hasOwn(leaguePassMarkets, country)) return 0
  const [season] = batch.seasons
  if (season.competitionId !== 'nba' || season.markets.some(row => row.country === country)) return 0
  const amountMinor = monthlyPrice(country, html)
  if (!amountMinor) return 0
  const verified = { ...evidence, validUntil: season.validUntil < evidence.validUntil ? season.validUntil : evidence.validUntil }
  if (verified.verifiedAt >= verified.validUntil) return 0
  const sourceUrl = leaguePassSources.blackouts
  const destinationId = 'nba-league-pass'
  const expectedListedFixtureIds = []
  for (const fixture of batch.fixtures) {
    if (fixture.startStatus !== 'scheduled' || fixture.participants.length !== 2) continue
    fixture.broadcasts.push({ ...verified, sourceUrl, country, destinationId, name: 'NBA League Pass',
      type: 'service', kind: 'live', airsAt: null })
    expectedListedFixtureIds.push(fixture.id)
  }
  if (!expectedListedFixtureIds.length) return 0
  season.markets.push({ ...verified, sourceUrl, country, expectedListedFixtureIds })
  batch.offers ??= []
  batch.offers.push({ ...verified, id: 'nba-league-pass-app-store-' + country.toLowerCase(), country,
    provider: 'NBA', plan: 'International LP Monthly', billingPeriod: 'month',
    currency: leaguePassMarkets[country][0], amountMinor, competitionIds: ['nba'], destinationIds: [destinationId],
    sourceUrl: leaguePassSources.store(country), entitlementSourceUrl: sourceUrl,
    terms: 'Monthly NBA League Pass purchased in the NBA app through the local Apple App Store.' })
  return expectedListedFixtureIds.length
}

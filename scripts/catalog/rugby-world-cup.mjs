import { words } from './european-broadcasts.mjs'
import { isDate } from './model.mjs'

const eventId = '14bc12d5-59bd-4c9e-b1cf-653ce66b72b7'
const competitionId = 'mens-rugby-world-cup'
const seasonId = competitionId + '-2027'
const startsOn = '2027-10-01'
const endsOn = '2027-11-13'
const organizerId = 'world-rugby'
const host = 'https://www.rugbyworldcup.com'

export const rugbyWorldCup = {
  fixtures: host + '/2027/en/matches',
  schedule: 'https://api.wr-rims-prod.pulselive.com/rugby/v3/event/' + eventId + '/schedule',
  stan: 'https://www.stan.com.au/watch/sport/rugby',
  stanPrices: 'https://help.stan.com.au/hc/en-us/articles/115005777028-Stan-subscription-plans',
  itv: host + '/en/news/1045829/world-rugby-unite-with-itv-to-bring-mens-rugby-world-cup-2027-to-fans-across-the-uk',
  tf1: 'https://www.world.rugby/news/1017909/world-rugby-and-tf1-group-extend-long-standing-partnership-for-mens-rugby-world-cup-2027-in-australia',
  paramount: 'https://www.world.rugby/media-zone/advisory/1000200?lang=en'
}

const teamCountries = {
  ARG: 'AR', AUS: 'AU', CAN: 'CA', CHI: 'CL', ENG: 'GB', ESP: 'ES', FIJ: 'FJ', FRA: 'FR',
  GEO: 'GE', HKG: 'HK', IRE: null, ITA: 'IT', JPN: 'JP', NZL: 'NZ', POR: 'PT', ROU: 'RO',
  RSA: 'ZA', SAM: 'WS', SCO: 'GB', TGA: 'TO', URU: 'UY', USA: 'US', WAL: 'GB', ZIM: 'ZW'
}
const logo = {
  url: host + '/wl-assets/tournaments/' + eventId + '/favicon-32x32.png', sourceUrl: rugbyWorldCup.fixtures
}
const organizer = {
  id: organizerId, name: 'World Rugby', kind: 'federation', country: null,
  logo: { url: 'https://www.world.rugby/resources/prod/v9.19.3/i/favicons/favicon-irb-32x32.png',
    sourceUrl: 'https://www.world.rugby/' }
}

export function parseRugbyWorldCup(schedule, evidence, viewing = {}) {
  const { event, matches } = schedule
  if (event?.id !== eventId || event.start?.label !== startsOn || event.end?.label !== endsOn ||
      !Array.isArray(matches) || matches.length !== 52) throw new Error('Incomplete 2027 Rugby World Cup schedule')
  const teams = new Map()
  const numbers = new Set()
  const stan = words(viewing.stan ?? '')
  const paramount = words(viewing.paramount ?? '')
  const hasStan = /Where can I watch Rugby Union in Australia\?/i.test(stan) &&
    /You will be able to watch every match of the Men.s Rugby World Cup 2027/i.test(stan)
  const hasParamount = /Paramount\+ will stream every match live with select matches airing on CBS/i.test(paramount) &&
    /Paramount\+ will stream CBS Sports. exclusive live coverage.{0,120}Men.s Rugby World Cup in 2027/i.test(paramount)
  const liveServices = []
  const stanDestination = 'stan-sport-au'
  if (hasStan) liveServices.push({
    country: 'AU', name: 'Stan Sport', destinationId: stanDestination, sourceUrl: rugbyWorldCup.stan
  })
  if (hasParamount) liveServices.push({
    country: 'US', name: 'Paramount+', destinationId: 'paramount-plus-us', sourceUrl: rugbyWorldCup.paramount
  })
  const fixtures = matches.map(match => {
    const number = Number(match.description?.match(/^Match (\d+)$/)?.[1])
    const date = match.time?.label
    const epoch = match.time?.millis
    const offset = match.time?.gmtOffset
    const postponed = ['P', 'UP'].includes(match.status)
    const cancelled = match.status === 'CC'
    if (!Number.isInteger(number) || number < 1 || number > 52 || numbers.has(number) ||
        !/^[0-9a-f-]{36}$/.test(match.matchId ?? '') || !isDate(date) || date < startsOn || date > endsOn ||
        match.venue?.country !== 'Australia' || !match.venue.name || match.teams?.length !== 2 ||
        match.events?.[0]?.id !== eventId || (!postponed && !cancelled &&
          (!Number.isSafeInteger(epoch) || ![8, 9.5, 10, 10.5, 11].includes(offset) ||
            new Date(epoch + offset * 3_600_000).toISOString().slice(0, 10) !== date))) {
      throw new Error('Invalid 2027 Rugby World Cup fixture ' + match.description)
    }
    numbers.add(number)
    const participants = []
    for (const [i, team] of match.teams.entries()) {
      if (!team.name) throw new Error('Missing Rugby World Cup team label')
      if (team.id === '0' && number > 36) continue
      const code = team.abbreviation
      if (!Object.hasOwn(teamCountries, code)) throw new Error('Unknown Rugby World Cup team ' + code)
      const id = 'rwc-mens-' + code.toLowerCase()
      teams.set(code, { id, name: team.name, country: teamCountries[code], kind: 'team',
        logo: { url: host + '/wl-assets/flags/balls/' + code + '.png', sourceUrl: rugbyWorldCup.fixtures } })
      participants.push({ organizationId: id, role: i === 0 ? 'home' : 'away' })
    }
    const broadcasts = cancelled || postponed ? [] : liveServices.map(service => ({
      ...evidence, ...service, type: 'service', kind: 'live', airsAt: null
    }))
    return {
      id: 'rwc-2027-' + match.matchId, seasonId, title: match.teams.map(team => team.name).join(' v '),
      date, venue: match.venue.name, venueCountry: 'AU', sourceUrl: rugbyWorldCup.schedule,
      startsAt: cancelled || postponed ? null : new Date(epoch).toISOString(),
      startStatus: cancelled ? 'cancelled' : postponed ? 'postponed' : 'scheduled', participants, broadcasts
    }
  })
  if (teams.size !== 24) throw new Error('Incomplete Rugby World Cup team inventory')
  const markets = liveServices.map(({ country, name, sourceUrl }) => ({
    ...evidence, country, sourceUrl, rightsHolders: [name],
    expectedListedFixtureIds: fixtures.filter(row => row.broadcasts.some(broadcast => broadcast.country === country))
      .map(row => row.id)
  }))
  const rights = [
    ['itv', 'GB', ['ITV'], /all 52 matches from Men.s Rugby World Cup 2027.{0,120}available live for UK audiences/i],
    ['tf1', 'FR', ['TF1 Group'], /TF1 securing exclusive French broadcast rights for Men.s Rugby World Cup 2027/i],
    ['paramount', 'US', ['Paramount+'], /Paramount\+ will stream CBS Sports. exclusive live coverage.{0,120}Men.s Rugby World Cup in 2027/i]
  ]
  for (const [key, country, rightsHolders, proof] of rights) {
    if (!markets.some(market => market.country === country) && proof.test(words(viewing[key] ?? ''))) {
      markets.push({ ...evidence, country, sourceUrl: rugbyWorldCup[key], rightsHolders, expectedListedFixtureIds: [] })
    }
  }

  const pricing = words(viewing.stanPrices ?? '')
  const base = pricing.match(/\bBasic with Ads\b[^$]{0,160}\$(\d+(?:\.\d{2})?)\s*a month/i)
  const addOn = pricing.match(/Sport package\s*,? which is available for \$(\d+(?:\.\d{2})?) a month on top of your base subscription plan/i)
  const offers = hasStan && base && addOn ? [{
    ...evidence, id: 'au-stan-sport-rugby-world-cup', provider: 'Stan', plan: 'Basic with Ads + Stan Sport',
    country: 'AU', currency: 'AUD', amountMinor: Math.round((Number(base[1]) + Number(addOn[1])) * 100), billingPeriod: 'month',
    sourceUrl: rugbyWorldCup.stanPrices, entitlementSourceUrl: rugbyWorldCup.stan, competitionIds: [competitionId],
    destinationIds: [stanDestination], terms: 'Standard monthly price including the required Stan base plan.'
  }] : []

  return {
    competitions: [{ id: competitionId, name: "Men's Rugby World Cup", sport: 'rugby', kind: 'tournament',
      leagueCountry: null, organizerId, logo }],
    organizations: [organizer, ...teams.values()], fixtures, offers,
    seasons: [{ ...evidence, id: seasonId, competitionId, label: '2027', startsOn, endsOn, markets,
      sourceUrl: rugbyWorldCup.schedule, expectedFixtureCount: 52, expectedFixtureIds: fixtures.map(row => row.id) }]
  }
}

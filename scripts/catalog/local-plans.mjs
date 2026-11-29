import { updateMarket } from './european-leagues.mjs'
import { words } from './european-broadcasts.mjs'

export const localPlanSources = {
  france: 'https://www.dazn.com/fr-FR/help/articles/16184063399709-abonnements-prix-et-contenu-de-dazn',
  unlimited:
    'https://support.espn.com/hc/en-us/articles/40375771733652-What-is-the-available-content-on-ESPN-Unlimited',
  canada: 'https://www.sportsnetplus.ca/pricing'
}

const toMinor = (price) => Math.round(Number(price.replace(',', '.')) * 100)

export function addFrenchPlans(batch, html, evidence) {
  const competition = batch.competitions[0].id
  const plan = competition === 'ligue-1' ? 'Ligue 1+' : 'DAZN'
  if (!['laliga', 'serie-a', 'ligue-1'].includes(competition)) return
  // Isolate the current season. The same help page also lists prior prices.
  const season = words(html).match(
    /Saison sportive 2026\/2027\s+(.*?)\s+Abonnements et plans précédents/i
  )?.[1]
  if (!season) return
  const [benefits, prices] = season.split('Prix (Euros)')
  const rights =
    competition === 'ligue-1'
      ? /Ligue 1\+ Toute la Ligue 1 McDonald.s via le service Ligue1\+\. 9 matchs en live/i
      : /DAZN L.intégralité de la Serie A, la Coppa Italia et la Supercoppa en exclusivité 100% de LALIGA/i
  if (!rights.test(benefits) || !prices) return
  // Standalone plan names occur immediately after the previous plan's price or terms.
  const name = plan.replace('+', '\\+')
  const block = prices.match(
    new RegExp(
      '(?:^|\\)|€)\\s*' +
        name +
        ' Prix avec engagement de 12 mois\\s*:\\s*(\\d+[.,]\\d{2})\\s*€/mois[^:]*?Prix sans engagement\\s*:\\s*(\\d+[.,]\\d{2})\\s*€/mois',
      'i'
    )
  )
  if (!block) return
  const destinationId = plan === 'DAZN' ? 'dazn-fr' : 'ligue-1-plus-fr'
  const sourceUrl = localPlanSources.france
  for (const fixture of batch.fixtures) {
    if (['cancelled', 'postponed'].includes(fixture.startStatus)) continue
    if (!fixture.broadcasts.some((b) => b.country === 'FR' && b.destinationId === destinationId)) {
      fixture.broadcasts.push({
        ...evidence,
        country: 'FR',
        destinationId,
        name: plan,
        type: 'service',
        kind: competition === 'ligue-1' ? 'live' : 'unspecified',
        airsAt: null,
        sourceUrl
      })
    }
  }
  updateMarket(batch, 'FR', sourceUrl, evidence)
  const offers = (batch.offers ??= [])
  for (const [suffix, price, terms] of [
    ['flex', block[2], 'Monthly rolling plan. A 30-day cancellation notice applies.'],
    ['commitment', block[1], 'Monthly instalment with a minimum 12-month commitment.']
  ]) {
    offers.push({
      ...evidence,
      id: 'fr-' + competition + '-' + suffix,
      country: 'FR',
      currency: 'EUR',
      provider: 'DAZN',
      plan,
      billingPeriod: 'month',
      amountMinor: toMinor(price),
      competitionIds: [competition],
      destinationIds: [destinationId],
      terms,
      sourceUrl,
      entitlementSourceUrl: sourceUrl
    })
  }
}

export function addUnlimitedPlans(batch, pricingHtml, benefitsHtml, pricingUrl, evidence) {
  const page = words(benefitsHtml)
  const sourceUrl = localPlanSources.unlimited
  const included = page.match(/This plan includes ([^.]+)\./i)?.[1]
  if (!included || !/ESPN Unlimited plan subscribers have access to all ESPN networks and ESPN\+/i.test(page))
    return
  const channels = new Set(
    included
      .replace(/, and /g, ', ')
      .split(', ')
      .map((s) => s.trim())
  )
  const competition = batch.competitions[0].id
  const eligible = new Set()
  for (const f of batch.fixtures)
    for (const b of f.broadcasts) {
      if (b.country === 'US' && ['service', 'channel'].includes(b.type) && channels.has(b.name))
        eligible.add(b.destinationId)
    }
  if (!eligible.size) return
  for (const [billingPeriod, pattern] of [
    ['month', /ESPN Unlimited Monthly Subscription \$(\d+\.\d{2})\/Month/i],
    ['year', /ESPN Unlimited Annual Subscription \$(\d+\.\d{2})\/Year/i]
  ]) {
    const price = words(pricingHtml).match(pattern)
    if (!price) continue
    const offers = (batch.offers ??= [])
    offers.push({
      ...evidence,
      id: 'us-espn-unlimited-' + competition + '-' + billingPeriod,
      country: 'US',
      currency: 'USD',
      provider: 'ESPN',
      plan: 'ESPN Unlimited',
      amountMinor: toMinor(price[1]),
      billingPeriod,
      competitionIds: [competition],
      destinationIds: [...eligible],
      terms: 'Direct US subscription. Local blackout rules can apply.',
      sourceUrl: pricingUrl,
      entitlementSourceUrl: sourceUrl
    })
  }
}

export function addCanadianHockeyPlans(batch, html, evidence) {
  const page = words(html)
  const premium = page.match(
    /Everything in STANDARD.{0,300}All US vs US matchups.{0,280}monthly Choose Plan \$(\d+\.\d{2}) Per month Annual Choose Plan (?:SAVE \d+% )?\$(\d+\.\d{2}) Per year/i
  )
  if (!premium) return
  const countries = new Map(batch.organizations.map((o) => [o.id, o.country]))
  const destinationIds = new Set(),
    fixtureIds = []
  for (const f of batch.fixtures) {
    if (f.participants.length !== 2 || !f.participants.every((p) => countries.get(p.organizationId) === 'US'))
      continue
    const listing = f.broadcasts.find((b) => b.country === 'CA' && b.type === 'service' && b.name === 'SN+')
    if (listing) {
      destinationIds.add(listing.destinationId)
      fixtureIds.push(f.id)
    }
  }
  if (!fixtureIds.length) return
  const offers = (batch.offers ??= [])
  for (const [i, billingPeriod] of ['month', 'year'].entries()) {
    offers.push({
      ...evidence,
      id: 'ca-sportsnet-premium-nhl-' + billingPeriod,
      country: 'CA',
      currency: 'CAD',
      provider: 'Sportsnet+',
      plan: 'Premium',
      amountMinor: toMinor(premium[i + 1]),
      billingPeriod,
      competitionIds: ['nhl'],
      destinationIds: [...destinationIds],
      fixtureIds,
      sourceUrl: localPlanSources.canada,
      entitlementSourceUrl: localPlanSources.canada,
      terms: 'Standard Canadian subscription. Regional feed restrictions can apply.'
    })
  }
}

export const bundesligaFreeSource =
  'https://www.bundesliga.com/en/bundesliga/news/bundesliga-broadens-broadcast-accessibility-for-fans-in-us-with-new-deals-versants-usa-sports-nbcuniversals-telemundo-38268'

export const fandangoBundesligaSource =
  'https://pressroom.versantmedia.com/usa-sports/press-releases/1-2-free-how-watch-bundesliga-fandango'

export function addFreeBundesliga(batch, html, evidence, sourceUrl = bundesligaFreeSource) {
  const article = words(html)
  const confirmed = sourceUrl === fandangoBundesligaSource ?
    /August 27, 2026/i.test(article) &&
      /270 live Bundesliga matches this season on Fandango/i.test(article) &&
      /Watch for free\. No cost\. No subscription\./i.test(article) :
    /upcoming 2026\/27 season/i.test(article) &&
      /matches on USA Network each season with all other matches available to stream for free on Fandango/i.test(article)
  if (!confirmed || batch.seasons[0].id !== 'bundesliga-2026-27') return
  const fixtureIds = [],
    destinationIds = new Set()
  for (const fixture of batch.fixtures) {
    const stream = fixture.broadcasts.find(
      (b) => b.country === 'US' && b.name === 'Fandango' && b.type === 'service'
    )
    if (!stream) continue
    fixtureIds.push(fixture.id)
    destinationIds.add(stream.destinationId)
  }
  if (!fixtureIds.length) return
  const offers = (batch.offers ??= [])
  offers.push({
    ...evidence,
    id: 'us-bundesliga-fandango-free',
    provider: 'Fandango',
    plan: 'Free stream',
    country: 'US',
    currency: 'USD',
    amountMinor: 0,
    billingPeriod: 'free',
    competitionIds: ['bundesliga'],
    destinationIds: [...destinationIds],
    fixtureIds,
    sourceUrl,
    entitlementSourceUrl: sourceUrl,
    terms: 'US fixtures explicitly listed on Fandango.'
  })
}

export const usSubscriptionPages = {
  serieA: 'https://www.paramountplus.com/sneak-peak/how-to-watch-milan-vs-inter-october-31-2026/',
  paramountStore: 'https://apps.apple.com/us/app/paramount/id530168168',
  peacockStore: 'https://apps.apple.com/us/app/peacock-tv-stream-tv-movies/id1508186374'
}

export function addUsStorePlans(batch, storeHtml, rightsHtml, evidence) {
  const competition = batch.competitions[0].id
  const store = words(storeHtml)
  const purchases = store.split('In-App Purchases Yes ').at(-1)
  if (purchases === store) return
  const plans = []
  let service, sourceUrl, entitlementSourceUrl
  if (competition === 'serie-a') {
    service = 'Paramount+'
    sourceUrl = usSubscriptionPages.paramountStore
    entitlementSourceUrl = usSubscriptionPages.serieA
    const rights = words(rightsHtml).match(/Paramount\+ Essential plan \(\$(\d+\.\d{2})\/month or \$\d+\.\d{2}\/year\) or Paramount\+ Premium plan \(\$(\d+\.\d{2})\/month or \$\d+\.\d{2}\/year\) will get you full access to all Serie A matches/i)
    if (!rights) return
    for (const [i, tier] of ['Essential', 'Premium'].entries()) {
      const name = service + ' ' + tier
      if (purchases.includes(name + ' $' + rights[i+1] + ' ') || purchases.includes(name + ': Monthly $' + rights[i+1] + ' ')) {
        plans.push([name, 'month', rights[i+1]])
      }
    }
  } else if (competition === 'nba') {
    service = 'Peacock'
    sourceUrl = entitlementSourceUrl = usSubscriptionPages.peacockStore
    if (!/With PEACOCK PREMIUM, stream the full library of movies, episodes, and seasons .{0,10}plus live sports and events/i.test(store)) return
    for (const [period, pattern] of [['month',/Peacock Premium \$(\d+\.\d{2}) /],['year',/Peacock Premium Annual \$(\d+\.\d{2}) /]]) {
      const price = purchases.match(pattern)
      if (price) plans.push(['Peacock Premium', period, price[1]])
    }
  } else return
  const destinations = new Set(batch.fixtures.flatMap(f => f.broadcasts.filter(b =>
    b.country === 'US' && b.type === 'service' && b.name === service).map(b => b.destinationId)))
  if (!destinations.size) return
  for (const [plan, billingPeriod, price] of plans) {
    const offers = batch.offers ??= []
    offers.push({ ...evidence, id: ['us',competition,plan.toLowerCase().replace(/[^a-z]+/g,'-'),billingPeriod].join('-'),
      provider:service, country:'US', currency:'USD', plan, billingPeriod, amountMinor:toMinor(price),
      competitionIds:[competition], destinationIds:[...destinations], sourceUrl, entitlementSourceUrl,
      terms:'US App Store subscription price. Applies to fixtures listed on this service.' })
  }
}

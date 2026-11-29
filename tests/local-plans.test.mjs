import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addFreeBundesliga,
  fandangoBundesligaSource,
  addFrenchPlans,
  addUnlimitedPlans,
  addCanadianHockeyPlans
} from '../scripts/catalog/local-plans.mjs'

const batch = (id, broadcasts) => ({
  competitions: [{ id }],
  seasons: [{ markets: [] }],
  fixtures: [{ id: 'game', startStatus: 'scheduled', broadcasts }]
})
test('French prices are per-market and keep the 12-month commitment visible', () => {
  const b = batch('laliga', [])
  const page =
    'Saison sportive 2026/2027 DAZN L’intégralité de la Serie A, la Coppa Italia et la Supercoppa en exclusivité 100% de LALIGA Prix (Euros) DAZN Prix avec engagement de 12 mois : 10.99€/mois (engagement) Prix sans engagement: 15.99€/mois Abonnements et plans précédents'
  addFrenchPlans(b, page.replace('2026/2027', '2025/2026'), {})
  assert.equal(b.offers, undefined)
  addFrenchPlans(b, page, {})
  assert.deepEqual(
    b.offers.map((o) => [o.country, o.amountMinor]),
    [
      ['FR', 1599],
      ['FR', 1099]
    ]
  )
  assert.match(b.offers[1].terms, /12-month/)
})
test('US plan covers only explicitly listed networks in the same market', () => {
  const b = batch('nba', [
    { name: 'ESPN', country: 'US', type: 'channel', destinationId: 'us1' },
    { name: 'ESPN', country: 'CA', type: 'channel', destinationId: 'ca1' },
    { name: 'ABC', country: 'US', type: 'channel', destinationId: 'us2' }
  ])
  addUnlimitedPlans(
    b,
    'ESPN Unlimited Monthly Subscription $31.99/Month',
    'ESPN Unlimited plan subscribers have access to all ESPN networks and ESPN+. This plan includes ESPN, ESPN2, and ESPN on ABC.',
    'https://example.org',
    {}
  )
  assert.deepEqual(b.offers[0].destinationIds, ['us1'])
  assert.equal(b.offers[0].amountMinor, 3199)
})
test('free Bundesliga broadcasts require both Fandango listings and season evidence', () => {
  const b = batch('bundesliga', [
    { country: 'US', name: 'Fandango', type: 'service', destinationId: 'fandango-us' }
  ])
  b.seasons[0].id = 'bundesliga-2026-27'
  b.fixtures.push({
    id: 'other',
    broadcasts: [{ country: 'US', name: 'USA Network', type: 'channel', destinationId: 'usa' }]
  })
  addFreeBundesliga(
    b,
    'upcoming 2026/27 season with matches on USA Network each season with all other matches available to stream for free on Fandango',
    {}
  )
  assert.deepEqual(
    b.offers.map((o) => [o.amountMinor, o.billingPeriod, o.fixtureIds]),
    [[0, 'free', ['game']]]
  )
})
test('broadcaster confirmation supplies the free Fandango price when the league page is unavailable', () => {
  const b = batch('bundesliga', [
    { country: 'US', name: 'Fandango', type: 'service', destinationId: 'fandango-us' }
  ])
  b.seasons[0].id = 'bundesliga-2026-27'
  addFreeBundesliga(b, 'August 27, 2026 – 270 live Bundesliga matches this season on Fandango. ' +
    'Watch for free. No cost. No subscription.', {}, fandangoBundesligaSource)
  assert.equal(b.offers[0].sourceUrl, fandangoBundesligaSource)
  assert.equal(b.offers[0].amountMinor, 0)
})
test('a Canadian hockey package cannot be applied to games outside its stated entitlement', () => {
  const b = batch('nhl', [{ country: 'CA', name: 'SN+', type: 'service', destinationId: 'sn-plus' }])
  b.organizations = [
    { id: 'a', country: 'US' },
    { id: 'b', country: 'CA' }
  ]
  b.fixtures[0].participants = [{ organizationId: 'a' }, { organizationId: 'b' }]
  const page =
    'Everything in STANDARD including All US vs US matchups monthly Choose Plan $44.99 Per month Annual Choose Plan SAVE 37% $344.99 Per year'
  addCanadianHockeyPlans(b, page, {})
  assert.equal(b.offers, undefined)
  b.organizations[1].country = 'US'
  addCanadianHockeyPlans(b, page, {})
  assert.deepEqual(
    b.offers.map((o) => [o.amountMinor, o.fixtureIds]),
    [
      [4499, ['game']],
      [34499, ['game']]
    ]
  )
})

test('US Serie A prices require a current matching store price for each named plan',async()=>{
  const {addUsStorePlans}=await import('../scripts/catalog/local-plans.mjs')
  const b=batch('serie-a',[{country:'US',name:'Paramount+',type:'service',destinationId:'paramount-us'}])
  const rights='Paramount+ Essential plan ($8.99/month or $89.99/year) or Paramount+ Premium plan ($13.99/month or $139.99/year) will get you full access to all Serie A matches.'
  addUsStorePlans(b,'In-App Purchases Yes Paramount+ Essential $9.99 Paramount+ Premium $13.99 Learn More',rights,{})
  assert.deepEqual(b.offers.map(o=>[o.plan,o.amountMinor,o.billingPeriod]),[['Paramount+ Premium',1399,'month']])
})

test('NBA international App Store prices are market-specific and do not imply an airtime', async () => {
  const { addLeaguePassMarket } = await import('../scripts/catalog/nba-league-pass.mjs')
  const b = batch('nba', [])
  const evidence = { verifiedAt: '2026-11-29T00:00:00.000Z', validUntil: '2026-11-30T00:00:00.000Z' }
  Object.assign(b.seasons[0], evidence, { competitionId: 'nba' })
  b.fixtures[0].participants = [{ organizationId: 'home' }, { organizationId: 'away' }]
  const page = '<link rel="canonical" href="https://apps.apple.com/fr/app/id484672289"> NBA MEDIA VENTURES, LLC ' +
    '<span>International LP Monthly</span> <span>21,99 €</span>'
  assert.equal(addLeaguePassMarket(b, 'GB', page, evidence), 0)
  assert.equal(addLeaguePassMarket(b, 'FR', page + '<span>International LP Monthly</span><span>10,99 €</span>', evidence), 0)
  assert.equal(addLeaguePassMarket(b, 'FR', page, evidence), 1)
  assert.equal(addLeaguePassMarket(b, 'FR', page, evidence), 0)
  assert.equal(b.offers[0].currency, 'EUR')
  assert.equal(b.offers[0].amountMinor, 2199)
  assert.equal(b.fixtures[0].broadcasts[0].airsAt, null)
})

import { Actor } from 'apify'
import { exportPublished, publishedDatasets } from './published.mjs'

const competitionFilters = ['sport', 'competition', 'season', 'kind', 'leagueCountry']
const fixtureFilters = [...competitionFilters, 'country', 'organization', 'from', 'to', 'broadcastsOnly']
const filtersByDataset = new Map([
  ['fixtures', fixtureFilters],
  ['competitions', competitionFilters],
  ['organizations', ['country', 'organization', 'organizationKind']],
  ['seasons', competitionFilters],
  ['offers', ['country', 'competition']],
  ['competition-inventory', ['country']],
  ['coverage', [...competitionFilters, 'country']],
  ...[...publishedDatasets].map(name => [name, []])
])

await Actor.main(async () => {
  const input = await Actor.getInput() ?? {}
  const standalone = process.env.STANDALONE_EXPORT === '1' && !process.env.CATALOG_API_URL
  const datasetName = input.dataset ?? (standalone ? 'events' : 'fixtures')
  const filters = filtersByDataset.get(datasetName)
  if (!filters) throw new Error('Unknown export dataset')
  const base = standalone ? await (await import('./standalone.mjs')).standaloneOrigin(datasetName) : process.env.CATALOG_API_URL
  if (!base) throw new Error('CATALOG_API_URL is required')
  const isPublished = publishedDatasets.has(datasetName)
  const path = isPublished ? 'feeds/' + datasetName : datasetName
  const url = new URL(`${base.replace(/\/+$/, '')}/v1/${path}`)
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('Use an HTTPS catalog URL')
  }
  for (const key of [...fixtureFilters, 'organizationKind']) {
    const value = input[key]
    if (value == null || value === '' || (key === 'broadcastsOnly' && value === false)) continue
    if (!filters.includes(key)) throw new Error(`The ${datasetName} dataset does not support the ${key} filter`)
    url.searchParams.set(key === 'organizationKind' ? 'kind' : key, value)
  }
  const maxRecords = input.maxRecords ?? 10000
  if (!Number.isInteger(maxRecords) || maxRecords < 1 || maxRecords > 100000) throw new Error('Choose a maxRecords value from 1 to 100000')
  const headers = { Accept: 'application/json' }
  if (process.env.CATALOG_TOKEN) headers.Authorization = `Bearer ${process.env.CATALOG_TOKEN}`
  if (process.env.RAPIDAPI_KEY) headers['X-RapidAPI-Key'] = process.env.RAPIDAPI_KEY
  if (process.env.RAPIDAPI_HOST) headers['X-RapidAPI-Host'] = process.env.RAPIDAPI_HOST
  let rows = []
  let metadata
  if (!isPublished) url.searchParams.set('limit', '200')
  do {
    const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`Catalog request failed with status ${response.status}`)
    const document = await response.json()
    if (isPublished) {
      const exported = exportPublished(datasetName, document, maxRecords)
      rows = exported.rows
      metadata = exported.metadata
      break
    }
    const { data, generatedAt, nextOffset, total } = document
    if (!Array.isArray(data) || typeof generatedAt !== 'string' ||
        !Number.isSafeInteger(total) || total < 0 ||
        (nextOffset !== null && nextOffset !== rows.length + data.length) ||
        (!data.length && nextOffset !== null)) {
      throw new Error('Unexpected catalog response')
    }
    if (total > maxRecords) throw new Error('Export exceeds maxRecords. Narrow the filters or raise maxRecords.')
    if (datasetName === 'fixtures' && data.some(row => row.scheduleStatus !== 'current')) {
      throw new Error('A selected season is stale')
    }
    rows.push(...data)
    if (nextOffset === null) {
      if (rows.length !== total) throw new Error('The export count changed during pagination')
      break
    }
    url.searchParams.set('generation', generatedAt)
    url.searchParams.set('offset', nextOffset)
  } while (true)
  const charging = Actor.getChargingManager()
  const { isPayPerEvent, perEventPrices } = charging.getPricingInfo()
  const exportEvent = 'apify-default-dataset-item'
  const chargesPerRow = isPayPerEvent && perEventPrices[exportEvent] > 0
  if (chargesPerRow && charging.calculateMaxEventChargeCountWithinLimit(exportEvent) < rows.length) {
    throw new Error(`The spending limit cannot cover this ${rows.length}-row export. Narrow the filters or raise the limit.`)
  }
  const dataset = chargesPerRow ? await Actor.openDataset() : null
  const existingRows = dataset ? (await dataset.getInfo())?.itemCount : 0
  if (dataset && !Number.isSafeInteger(existingRows)) throw new Error('The export dataset is unavailable.')
  for (let offset = 0; offset < rows.length; offset += 200) {
    await Actor.pushData(rows.slice(offset, offset + 200))
  }
  if (dataset && (await dataset.getInfo())?.itemCount !== existingRows + rows.length) {
    throw new Error('The platform saved only part of the paid export.')
  }
  await Actor.setValue('EXPORT_SUMMARY', {
    dataset: datasetName, records: rows.length, country: input.country ?? null, season: input.season ?? null,
    ...(metadata && { metadata })
  })
})

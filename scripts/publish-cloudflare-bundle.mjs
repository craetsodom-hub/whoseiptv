// Build the KV bundle file for `wrangler kv bulk put` from a catalog
// snapshot. Refuses to publish anything that is not sellable: the snapshot
// must validate and pass verifySellable (current season + fixtures), so a
// broken or stale build can never replace the last good snapshot in KV.
// Usage: node scripts/publish-cloudflare-bundle.mjs <catalog.json> <bundle.json>
import { readFile, writeFile } from 'node:fs/promises'
import { buildBundle } from '../deploy/cloudflare/bundle.mjs'
import { indexCatalog } from './catalog/model.mjs'
import { verifySellable } from './catalog/release.mjs'

const [catalogPath, bundlePath] = process.argv.slice(2)
if (!catalogPath || !bundlePath) {
  throw new Error('Usage: publish-cloudflare-bundle.mjs <catalog.json> <bundle.json>')
}
const catalog = JSON.parse(await readFile(catalogPath, 'utf8'))
const report = await verifySellable(indexCatalog(catalog))
if (!report.ready) {
  throw new Error(`Catalog is not sellable, refusing to publish: ${JSON.stringify(report.issues)}`)
}
const { entries } = buildBundle(catalog, { validUntil: report.validUntil })
await writeFile(bundlePath, JSON.stringify(entries))
const totalBytes = entries.reduce((sum, entry) => sum + entry.value.length, 0)
console.log(JSON.stringify({
  event: 'cloudflare_bundle', generatedAt: catalog.generatedAt, validUntil: report.validUntil,
  keys: entries.length, totalBytes, counts: report.counts
}))

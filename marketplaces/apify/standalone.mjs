import { execFile } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { catalogHandler } from '../../scripts/catalog/api.mjs'
import { indexCatalog } from '../../scripts/catalog/model.mjs'
import { auditObserved } from '../../scripts/catalog/release.mjs'
import { publishedFeeds } from '../../scripts/catalog/published-feeds.mjs'
import { publishedDatasets } from './published.mjs'

export async function standaloneOrigin(dataset) {
  let index
  if (!publishedDatasets.has(dataset)) {
    const directory = await mkdtemp(join(tmpdir(), 'sports-catalog-'))
    try {
      const path = join(directory, 'catalog.json')
      const builder = fileURLToPath(new URL('../../scripts/build-season-catalog.mjs', import.meta.url))
      await promisify(execFile)(process.execPath, [builder, path], { cwd: fileURLToPath(new URL('../../', import.meta.url)),
        timeout: 480_000, maxBuffer: 256 * 1024 })
      index = indexCatalog(JSON.parse(await readFile(path, 'utf8')))
      if (!auditObserved(index).ready) throw new Error('No current observed catalog is available')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  const publishedFeed = publishedFeeds([...publishedDatasets].join(','))
  const server = createServer(catalogHandler({ snapshot: () => index, publishedFeed }))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  server.unref()
  return 'http://127.0.0.1:' + server.address().port
}

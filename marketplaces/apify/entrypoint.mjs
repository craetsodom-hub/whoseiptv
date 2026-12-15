import { tmpdir } from 'node:os'
import { join } from 'node:path'

if (process.env.APIFY_META_ORIGIN === 'STANDBY') {
  if (!process.env.CATALOG_TOKEN && !process.env.RAPIDAPI_PROXY_SECRET) throw new Error('Configure an origin credential for server mode')
  process.env.CATALOG_HOST = '0.0.0.0'
  process.env.PORT = process.env.ACTOR_WEB_SERVER_PORT ?? '4321'
  process.env.CATALOG_PATH ??= join(tmpdir(), 'whoseiptv', 'catalog.json')
  process.env.CATALOG_RELEASE_MODE ??= 'observed'
  process.env.CATALOG_REFRESH_MINUTES ??= '180'
  await import('../../scripts/serve-season-catalog.mjs')
} else {
  await import('./actor.mjs')
}

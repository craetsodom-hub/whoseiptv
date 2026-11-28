import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const api = 'https://api.apify.com/v2'
const source = 'https://github.com/craetsodom-hub/whoseiptv.git#main:marketplaces/apify'

export async function prepareActor(env, request = fetch, pause = delay) {
  const {
    APIFY_TOKEN: apiToken,
    CATALOG_PUBLIC_URL: publicUrl,
    CATALOG_TOKEN: token,
    GITHUB_SHA: revision
  } = env
  if (!apiToken || !publicUrl || !token)
    throw new Error('Configure APIFY_TOKEN, CATALOG_PUBLIC_URL and CATALOG_TOKEN')
  if (!/^[a-f\d]{40}$/.test(revision ?? '')) throw new Error('Supply the verified main commit in GITHUB_SHA')
  const origin = new URL(publicUrl)
  if (
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('Use the HTTPS catalog origin')
  const definition = JSON.parse(
    await readFile(new URL('../marketplaces/apify/.actor/actor.json', import.meta.url))
  )
  async function call(path, { body, allowMissing = false } = {}) {
    const response = await request(api + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + apiToken, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000)
    })
    if (response.status === 404 && allowMissing) return null
    if (!response.ok) throw new Error('Apify returned HTTP ' + response.status + ' for ' + path.split('?')[0])
    return (await response.json()).data
  }
  const user = await call('/users/me')
  if (!user?.username || !user.id) throw new Error('Apify did not identify the seller workspace')
  const address = '/actors/' + encodeURIComponent(user.username + '~' + definition.name)
  let actor = await call(address, { allowMissing: true })
  if (!actor) {
    actor = await call('/actors', {
      body: {
        name: definition.name,
        title: definition.title,
        isPublic: false,
        versions: [
          {
            versionNumber: definition.version,
            sourceType: 'GIT_REPO',
            gitRepoUrl: source,
            applyEnvVarsToBuild: false,
            envVars: [
              { name: 'CATALOG_API_URL', value: origin.origin, isSecret: false },
              { name: 'CATALOG_TOKEN', value: token, isSecret: true }
            ]
          }
        ]
      }
    })
  }
  if (!actor?.id || actor.userId !== user.id || actor.isPublic !== false)
    throw new Error('Expected a private Actor in the authenticated workspace')
  const base = '/actors/' + encodeURIComponent(actor.id)
  const version = await call(base + '/versions/' + definition.version)
  if (
    version.sourceType !== 'GIT_REPO' ||
    version.gitRepoUrl !== source ||
    version.applyEnvVarsToBuild === true ||
    !version.envVars?.some((v) => v.name === 'CATALOG_API_URL' && v.value === origin.origin) ||
    !version.envVars?.some((v) => v.name === 'CATALOG_TOKEN' && v.isSecret === true)
  ) {
    throw new Error('The existing private Actor has a different source or deployment configuration')
  }
  const builds = await call(base + '/builds?desc=1&limit=20')
  const latest = builds.items.find(
    (b) =>
      b.buildNumber?.startsWith(definition.version + '.') &&
      ['SUCCEEDED', 'READY', 'RUNNING'].includes(b.status)
  )
  let build = latest ? await call('/actor-builds/' + encodeURIComponent(latest.id)) : null
  if (!build || (build.status === 'SUCCEEDED' && build.gitCommitId !== revision)) {
    build = await call(base + '/builds?version=' + definition.version + '&tag=latest', { body: {} })
  }
  const deadline = Date.now() + 15 * 60_000
  while (['READY', 'RUNNING'].includes(build.status) && Date.now() < deadline) {
    await pause(5000)
    build = await call('/actor-builds/' + encodeURIComponent(build.id))
  }
  if (build.status !== 'SUCCEEDED' || build.gitCommitId !== revision)
    throw new Error('The private Actor build did not verify the expected main commit')
  return { actorId: actor.id, buildId: build.id, revision, visibility: 'private' }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    console.log(JSON.stringify(await prepareActor(process.env)))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

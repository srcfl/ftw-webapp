import schema from '../../contract/research-episode-v1.schema.json'
import {
  bearerKey,
  episodePrefix,
  findForbiddenKey,
  readGzipJson,
  Refusal,
  researchIdFor,
  schemaError,
  type Upload,
} from './checks.ts'

const SCHEMA_PATH = '/schema/research-episode-v1.schema.json'

const ABOUT = `FTW research uploads.

FTW boxes whose owners said yes send one-day episodes of household load, solar,
prices, forecasts and plans here. Each household sends under a pseudonymous id
derived from a key only its box holds. Turning sharing off stops the uploads;
days already sent stay unless the owner asks for them to be deleted. Boxes that
began sharing before 8 December 2026 still delete them when sharing stops.

POST /v1    store episodes (gzip JSON, bearer key)
DELETE /v1  delete every episode for the bearer key
GET ${SCHEMA_PATH}
`

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    try {
      if (request.method === 'GET' && pathname === '/') {
        return new Response(ABOUT, {
          headers: { 'content-type': 'text/plain; charset=utf-8', ...COMMON_HEADERS },
        })
      }
      if (request.method === 'GET' && pathname === SCHEMA_PATH) {
        return new Response(JSON.stringify(schema, null, 2) + '\n', {
          headers: { 'content-type': 'application/schema+json', ...COMMON_HEADERS },
        })
      }
      if (pathname === '/v1' && request.method === 'POST') return await store(request, env)
      if (pathname === '/v1' && request.method === 'DELETE') return await erase(request, env)
      return refuse(404, 'not found')
    } catch (error) {
      if (error instanceof Refusal) return refuse(error.status, error.message)
      // The kind of error only: never a header, a body or an address.
      console.error('research: request failed', {
        kind: error instanceof Error ? error.name : 'unknown',
      })
      return refuse(500, 'try again later')
    }
  },
}

async function store(request: Request, env: Env): Promise<Response> {
  const researchId = await authorize(request)

  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase()
  const encoding = (request.headers.get('content-encoding') ?? '').trim().toLowerCase()
  if (type !== 'application/json' || encoding !== 'gzip') {
    throw new Refusal(415, 'send application/json with content-encoding gzip')
  }

  const body = await readGzipJson(request)
  const key = findForbiddenKey(body)
  if (key !== null) throw new Refusal(400, `forbidden key ${key}`)
  const mismatch = schemaError(body)
  if (mismatch !== null) throw new Refusal(400, mismatch)

  const upload = body as Upload
  if (upload.research_id !== researchId) throw new Refusal(403, 'research_id does not match the key')

  const prefix = episodePrefix(researchId)
  const ids = new Set<string>()
  for (const episode of upload.episodes) {
    if (!episode.episode_id.startsWith(prefix)) {
      throw new Refusal(400, `episode_id must start with ${prefix}`)
    }
    if (ids.has(episode.episode_id)) throw new Refusal(400, 'episode_id appears twice')
    ids.add(episode.episode_id)
  }

  await Promise.all(
    upload.episodes.map(async (episode) =>
      env.EPISODES.put(`v1/${researchId}/${episode.episode_id}.json.gz`, await gzip(JSON.stringify(episode)), {
        httpMetadata: { contentType: 'application/json', contentEncoding: 'gzip' },
        customMetadata: {
          start_ms: String(episode.start_ms),
          schema_version: String(episode.schema_version),
        },
      })
    )
  )
  return reply({ stored: upload.episodes.length })
}

async function erase(request: Request, env: Env): Promise<Response> {
  const researchId = await authorize(request)
  const prefix = `v1/${researchId}/`
  let deleted = 0
  let cursor: string | undefined
  do {
    const page = await env.EPISODES.list(cursor === undefined ? { prefix } : { prefix, cursor })
    const keys = page.objects.map((object) => object.key)
    if (keys.length > 0) await env.EPISODES.delete(keys)
    deleted += keys.length
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor !== undefined)
  return reply({ deleted })
}

/** The research id the bearer key stands for; 401 without a well-formed key. */
async function authorize(request: Request): Promise<string> {
  const key = bearerKey(request.headers.get('authorization'))
  if (key === null) throw new Refusal(401, 'send Authorization: Bearer and the 64-hex research key')
  return researchIdFor(key)
}

async function gzip(text: string): Promise<ArrayBuffer> {
  const compressed = new Response(text).body!.pipeThrough(new CompressionStream('gzip'))
  return new Response(compressed).arrayBuffer()
}

const COMMON_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
}

function reply(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, { status, headers: COMMON_HEADERS })
}

function refuse(status: number, reason: string): Response {
  const response = reply({ error: reason }, status)
  if (status === 401) response.headers.set('www-authenticate', 'Bearer')
  return response
}

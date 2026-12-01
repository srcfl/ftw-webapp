import { Validator, type Schema } from '@cfworker/json-schema'
import schema from '../../contract/research-episode-v1.schema.json'

/** Compressed body limit. The schema promises the box no more than this. */
export const MAX_COMPRESSED_BYTES = 256 * 1024
/** Expanded body limit, so a small gzip bomb cannot fill the Worker's memory. */
export const MAX_EXPANDED_BYTES = 4 * 1024 * 1024

/**
 * Keys that name a place, a person, a device or a secret. The schema closes
 * every object, so none of these can pass it today; this list still refuses
 * them if a later schema version opens an object by mistake. Matched against
 * every object key in the body, ignoring case.
 */
export const FORBIDDEN_KEYS = [
  'site_id',
  'gateway_id',
  'device_id',
  'device_name',
  'latitude',
  'longitude',
  'lat',
  'lon',
  'occupancy',
  'hostname',
  'ip',
  'mac',
  'serial',
  'token',
  'password',
  'secret',
  'endpoint',
  'decision_id',
  'config_version',
  'email',
  'address',
] as const

const forbidden: ReadonlySet<string> = new Set(FORBIDDEN_KEYS)

/** A request refused on purpose: the status and a short reason for the box. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    reason: string
  ) {
    super(reason)
  }
}

export interface Episode {
  episode_id: string
  start_ms: number
  schema_version: number
}

/** The parts of a schema-valid upload this Worker reads. */
export interface Upload {
  research_id: string
  episodes: Episode[]
}

/** The 64 lowercase hex digits of a bearer key, or null. */
export function bearerKey(header: string | null): string | null {
  const [scheme, key, ...rest] = (header ?? '').split(' ')
  if (scheme?.toLowerCase() !== 'bearer' || rest.length > 0) return null
  return key !== undefined && /^[0-9a-f]{64}$/.test(key) ? key : null
}

/** Lowercase hex of the first 16 bytes of SHA-256 over the 32 key bytes. */
export async function researchIdFor(keyHex: string): Promise<string> {
  const key = new Uint8Array(32)
  for (let i = 0; i < 32; i++) key[i] = Number.parseInt(keyHex.slice(2 * i, 2 * i + 2), 16)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', key))
  return Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Read a gzip JSON body within both size limits. */
export async function readGzipJson(request: Request): Promise<unknown> {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > MAX_COMPRESSED_BYTES) {
    throw new Refusal(413, 'body is over 256 KiB')
  }
  if (request.body === null) throw new Refusal(400, 'body is empty')

  const compressed = await readAtMost(request.body, MAX_COMPRESSED_BYTES, 'body is over 256 KiB')
  let expanded: Uint8Array
  try {
    const stream = new Response(compressed).body!.pipeThrough(new DecompressionStream('gzip'))
    expanded = await readAtMost(stream, MAX_EXPANDED_BYTES, 'body expands past 4 MiB')
  } catch (error) {
    if (error instanceof Refusal) throw error
    throw new Refusal(400, 'body is not gzip')
  }

  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(expanded))
  } catch {
    throw new Refusal(400, 'body is not JSON')
  }
}

async function readAtMost(
  stream: ReadableStream<Uint8Array>,
  limit: number,
  tooBig: string
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => {})
      throw new Refusal(413, tooBig)
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

/**
 * The first forbidden key anywhere in the tree, or null. A loop rather than
 * recursion: the body is not yet checked, and deep nesting must not overflow
 * the stack.
 */
export function findForbiddenKey(value: unknown): string | null {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const item = pending.pop()
    if (typeof item !== 'object' || item === null) continue
    if (Array.isArray(item)) {
      for (const child of item) pending.push(child)
      continue
    }
    for (const [key, child] of Object.entries(item)) {
      if (forbidden.has(key.toLowerCase())) return key
      pending.push(child)
    }
  }
  return null
}

const validator = new Validator(schema as unknown as Schema, '2020-12', true)

/** Where the body first breaks the schema, or null when it matches. */
export function schemaError(value: unknown): string | null {
  const result = validator.validate(value)
  if (result.valid) return null
  // The validator reports the chain from the root down; the deepest entry
  // names the field the box got wrong.
  let deepest = result.errors[0]
  for (const error of result.errors) {
    if (!deepest || error.instanceLocation.length > deepest.instanceLocation.length) deepest = error
  }
  return `does not match the schema at ${deepest?.instanceLocation ?? '#'}`
}

/** The id rule from the schema: ftw-, the first 8 hex of research_id, then -. */
export function episodePrefix(researchId: string): string {
  return `ftw-${researchId.slice(0, 8)}-`
}

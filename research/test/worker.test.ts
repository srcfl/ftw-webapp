import { env as cloudflareEnv, reset } from 'cloudflare:test'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import schemaFile from '../../contract/research-episode-v1.schema.json'
import {
  FORBIDDEN_KEYS,
  MAX_COMPRESSED_BYTES,
  MAX_EXPANDED_BYTES,
  findForbiddenKey,
  researchIdFor,
  schemaError,
} from '../src/checks.ts'
import worker from '../src/index.ts'

const env = cloudflareEnv as unknown as Env
const URL_V1 = 'https://research.ftw.energy/v1'

beforeEach(async () => {
  await reset()
})

// ---------------------------------------------------------------------------
// Fixture: one household, built field by field from
// contract/research-episode-v1.schema.json. A test below proves it matches.

/** A random 32-byte research key as 64 lowercase hex digits. */
function newKey(): string {
  return hex(crypto.getRandomValues(new Uint8Array(32)))
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The id the box derives, computed apart from the Worker's own code. */
function idFor(key: string): string {
  return createHash('sha256').update(Buffer.from(key, 'hex')).digest('hex').slice(0, 32)
}

/** A repeatable value in [0, 1), so sizes and contents do not wander. */
function wobble(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453
  return x - Math.floor(x)
}

const tenth = (x: number): number => Math.round(x * 10) / 10
const DECISION_SLOTS = Array.from({ length: 24 }, (_, i) => String(i * 4))

function series(length: number, value: (i: number) => number | null): (number | null)[] {
  return Array.from({ length }, (_, i) => value(i))
}

const load = (i: number): number => tenth(700 + 500 * Math.sin((i / 96) * 2 * Math.PI) ** 2 + 300 * wobble(i))
const pv = (i: number): number => {
  const slot = i % 96
  return slot < 32 || slot > 68 ? 0 : tenth(4000 * Math.sin(((slot - 32) / 36) * Math.PI) * (0.6 + 0.4 * wobble(i + 7)))
}
const signed = (i: number, scale: number): number => tenth(scale * (wobble(i + 3) - 0.5))
const soc = (i: number): number => Math.round((0.2 + 0.7 * wobble(i + 11)) * 1000) / 1000

function snapshot(at: number) {
  return {
    origin_offset_min: -7,
    load_w: series(96, (i) => load(at + i)),
    pv_w: series(96, (i) => pv(at + i)),
    load_sigma_w: series(96, (i) => tenth(Math.max(150, 0.2 * load(at + i)))),
    pv_sigma_w: series(96, (i) => tenth(0.3 * pv(at + i))),
  }
}

function plan(at: number) {
  return {
    origin_offset_min: -3,
    engine: 'energyplan',
    status: 'optimal',
    mode: 'savings',
    total_cost_ore: 2412.7,
    params: {
      initial_soc: 0.42,
      soc_min: 0.1,
      soc_max: 0.95,
      capacity_wh: 10240,
      max_charge_w: 5120,
      max_discharge_w: 5120,
      charge_efficiency: 0.95,
      discharge_efficiency: 0.95,
      terminal_soc_price_ore_kwh: 85.2,
    },
    battery_w: series(96, (i) => signed(at + i, 8000)),
    grid_w: series(96, (i) => signed(at + i + 1, 9000)),
    soc: series(96, (i) => soc(at + i)),
    ev_w: series(96, () => 0),
    pv_w: series(96, (i) => pv(at + i)),
    load_w: series(96, (i) => load(at + i)),
    cost_ore: series(96, (i) => signed(at + i + 2, 60)),
  }
}

function episode(researchId: string, day: number) {
  const date = `202611${String(day).padStart(2, '0')}`
  return {
    schema_version: 1,
    episode_id: `ftw-${researchId.slice(0, 8)}-d${date}`,
    source: 'ftw_core',
    regime: 'real_se4',
    timezone: 'Europe/Stockholm',
    core_version: '0.175.0',
    start_ms: Date.UTC(2026, 10, day) - 3_600_000,
    slot_len_min: 15,
    sim_slots: 96,
    horizon_slots: 96,
    decision_stride: 8,
    data_resolution_min: 15,
    coverage: { load: 1, pv: 0.995, price: 1, forecast: 1 },
    actual_load_w: series(192, load),
    // One missing reading, as a real day has.
    actual_pv_w: series(192, (i) => (i === 50 ? null : pv(i))),
    price_buy_ore: series(192, (i) => tenth(90 + 80 * wobble(i + 5))),
    price_sell_ore: series(192, (i) => tenth(-5 + 70 * wobble(i + 5))),
    forecast_series: 'champion',
    forecast_issues: Object.fromEntries(DECISION_SLOTS.map((s) => [s, snapshot(Number(s))])),
    forecast_load_w: series(192, (i) => load(i + 1)),
    forecast_pv_w: series(192, (i) => pv(i + 1)),
    forecast_load_sigma_w: series(192, (i) => tenth(Math.max(150, 0.2 * load(i + 1)))),
    forecast_pv_sigma_w: series(192, (i) => tenth(0.3 * pv(i + 1))),
    plans: Object.fromEntries(DECISION_SLOTS.map((s) => [s, plan(Number(s))])),
    weather_forecast: {
      causal: true,
      temp_c: series(192, (i) => tenth(2 + 6 * wobble(i + 13))),
      cloud_pct: series(192, (i) => Math.round(100 * wobble(i + 17))),
      ghi_w_m2: series(192, (i) => tenth(pv(i) / 8)),
    },
    measured: {
      grid_w: series(192, (i) => signed(i + 19, 9000)),
      pv_w: series(192, pv),
      battery_w: series(192, (i) => signed(i + 23, 8000)),
      ev_w: series(192, () => 0),
      battery_soc: series(192, soc),
    },
    site: {
      max_import_w: 13800,
      max_export_w: 13800,
      battery: {
        capacity_wh: 10240,
        initial_soc: 0.42,
        min_soc: 0.1,
        max_soc: 0.95,
        max_charge_w: 5120,
        max_discharge_w: 5120,
        charge_efficiency: 0.95,
        discharge_efficiency: 0.95,
      },
      ev: { enabled: false },
      demand_charge: { enabled: false },
      meta: {
        zone: 'SE4',
        month: 11,
        has_pv: true,
        has_battery: true,
        has_ev: false,
        has_heat_pump: true,
        has_demand_tariff: false,
      },
      drivers: ['sungrow', 'easee'],
      weather_cell: { south_deg: 55.5, west_deg: 13, height_deg: 0.5, width_deg: 1 },
      params_source: 'plan',
    },
    outcome: { slots: 96, import_wh: 14210.5, export_wh: 3120.2, cost_ore: 1688.4 },
  }
}

type Episode = ReturnType<typeof episode>

function upload(researchId: string, days: number[] = [10, 11]) {
  return {
    schema: 'ftw.research.episode/1',
    research_id: researchId,
    episodes: days.map((day) => episode(researchId, day)),
  }
}

async function gzip(data: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Response(data).body!.pipeThrough(new CompressionStream('gzip'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

async function gunzipJson(data: ArrayBuffer): Promise<unknown> {
  const stream = new Response(data).body!.pipeThrough(new DecompressionStream('gzip'))
  return JSON.parse(await new Response(stream).text())
}

async function post(
  key: string | null,
  body: BodyInit,
  headers: Record<string, string> = {}
): Promise<Response> {
  return worker.fetch(
    new Request(URL_V1, {
      method: 'POST',
      body,
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
        ...(key === null ? {} : { authorization: `Bearer ${key}` }),
        ...headers,
      },
    }),
    env
  )
}

async function send(key: string, body: unknown): Promise<Response> {
  return post(key, await gzip(JSON.stringify(body)))
}

async function erase(key: string): Promise<Response> {
  return worker.fetch(
    new Request(URL_V1, { method: 'DELETE', headers: { authorization: `Bearer ${key}` } }),
    env
  )
}

async function storedKeys(researchId: string): Promise<string[]> {
  const listing = await env.EPISODES.list({ prefix: `v1/${researchId}/` })
  return listing.objects.map((object) => object.key).sort()
}

async function errorOf(response: Response): Promise<string> {
  return (await response.json<{ error: string }>()).error
}

// ---------------------------------------------------------------------------

describe('the fixture', () => {
  it('matches the schema, so every refusal below is about the one thing it changes', () => {
    const key = newKey()
    expect(schemaError(upload(idFor(key)))).toBeNull()
    expect(findForbiddenKey(upload(idFor(key)))).toBeNull()
  })
})

describe('research id', () => {
  it('is the first 16 bytes of SHA-256 over the 32 key bytes, not over the hex text', async () => {
    expect(await researchIdFor('0'.repeat(64))).toBe('66687aadf862bd776c8fc18b8e9f8e20')
    const key = newKey()
    expect(await researchIdFor(key)).toBe(idFor(key))
  })
})

describe('POST /v1', () => {
  it('stores each episode as its own gzip object under the research id', async () => {
    const key = newKey()
    const id = idFor(key)
    const body = upload(id)

    const response = await send(key, body)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ stored: 2 })

    expect(await storedKeys(id)).toEqual([
      `v1/${id}/ftw-${id.slice(0, 8)}-d20261110.json.gz`,
      `v1/${id}/ftw-${id.slice(0, 8)}-d20261111.json.gz`,
    ])
    const object = await env.EPISODES.get(`v1/${id}/${body.episodes[0]!.episode_id}.json.gz`)
    expect(object).not.toBeNull()
    expect(object!.customMetadata).toEqual({
      start_ms: String(body.episodes[0]!.start_ms),
      schema_version: '1',
    })
    expect(await gunzipJson(await object!.arrayBuffer())).toEqual(body.episodes[0])
  })

  it('replaces an episode that is sent again, keeping one object per episode', async () => {
    const key = newKey()
    const id = idFor(key)
    await send(key, upload(id))

    const again = upload(id)
    again.episodes[0]!.outcome.cost_ore = 1.5
    const response = await send(key, again)
    expect(response.status).toBe(200)

    expect(await storedKeys(id)).toHaveLength(2)
    const object = await env.EPISODES.get(`v1/${id}/${again.episodes[0]!.episode_id}.json.gz`)
    const stored = (await gunzipJson(await object!.arrayBuffer())) as Episode
    expect(stored.outcome.cost_ore).toBe(1.5)
  })

  it('refuses a key the schema does not name, at any depth', async () => {
    const key = newKey()
    const id = idFor(key)

    const top = { ...upload(id), note: 'hello' }
    const top_response = await send(key, top)
    expect(top_response.status).toBe(400)
    expect(await errorOf(top_response)).toContain('schema')

    const inner = upload(id)
    Object.assign(inner.episodes[1]!.site.meta, { owner_note: 'x' })
    const inner_response = await send(key, inner)
    expect(inner_response.status).toBe(400)
    expect(await errorOf(inner_response)).toContain('/episodes/1/site/meta')

    expect(await storedKeys(id)).toEqual([])
  })

  it('refuses a body that breaks a value rule', async () => {
    const key = newKey()
    const id = idFor(key)
    const body = upload(id)
    body.episodes[0]!.actual_load_w.pop()
    const response = await send(key, body)
    expect(response.status).toBe(400)
    expect(await errorOf(response)).toContain('/episodes/0/actual_load_w')
  })

  it('refuses a forbidden key nested deep, whatever its case', async () => {
    const key = newKey()
    const id = idFor(key)
    const body = upload(id)
    Object.assign(body.episodes[1]!.plans['44']!.params, { Serial: 'ABC123' })

    const response = await send(key, body)
    expect(response.status).toBe(400)
    expect(await errorOf(response)).toBe('forbidden key Serial')
    expect(await storedKeys(id)).toEqual([])
  })

  it('refuses a research_id that the key does not stand for', async () => {
    const key = newKey()
    const other = idFor(newKey())
    const response = await send(key, upload(other))
    expect(response.status).toBe(403)
    expect(await storedKeys(other)).toEqual([])
    expect(await storedKeys(idFor(key))).toEqual([])
  })

  it('refuses an episode_id that does not start with ftw- and the id prefix', async () => {
    const key = newKey()
    const id = idFor(key)
    const body = upload(id)
    body.episodes[1]!.episode_id = `ftw-${idFor(newKey()).slice(0, 8)}-d20261111`
    const response = await send(key, body)
    expect(response.status).toBe(400)
    expect(await errorOf(response)).toContain(`ftw-${id.slice(0, 8)}-`)
    expect(await storedKeys(id)).toEqual([])
  })

  it('refuses the same episode twice in one upload', async () => {
    const key = newKey()
    const id = idFor(key)
    const response = await send(key, upload(id, [10, 10]))
    expect(response.status).toBe(400)
    expect(await storedKeys(id)).toEqual([])
  })

  it('refuses a missing or malformed bearer key', async () => {
    const key = newKey()
    const body = await gzip(JSON.stringify(upload(idFor(key))))
    for (const authorization of [
      null,
      `Basic ${key}`,
      `Bearer ${key.toUpperCase()}`,
      `Bearer ${key.slice(1)}`,
      `Bearer ${key} extra`,
      `Bearer  ${key}`,
    ]) {
      const response = await post(null, body, authorization === null ? {} : { authorization })
      expect(response.status, String(authorization)).toBe(401)
      expect(response.headers.get('www-authenticate')).toBe('Bearer')
    }
  })

  it('refuses a body that is not gzip JSON by its headers', async () => {
    const key = newKey()
    const body = await gzip(JSON.stringify(upload(idFor(key))))
    expect((await post(key, body, { 'content-encoding': 'br' })).status).toBe(415)
    expect((await post(key, body, { 'content-encoding': 'identity' })).status).toBe(415)
    expect((await post(key, body, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await post(key, body, { 'content-type': 'application/json; charset=utf-8' })).status).toBe(200)
  })

  it('refuses a compressed body over 256 KiB, by its length and while reading', async () => {
    const key = newKey()
    const big = new Uint8Array(MAX_COMPRESSED_BYTES + 1)

    const declared = await post(key, big, { 'content-length': String(big.byteLength) })
    expect(declared.status).toBe(413)

    // No length to read: the Worker has to count as it goes.
    const streamed = await post(key, new Response(big).body!)
    expect(streamed.status).toBe(413)
    expect(await errorOf(streamed)).toContain('256 KiB')
  })

  it('refuses a body that expands past 4 MiB', async () => {
    const key = newKey()
    const padding = ' '.repeat(MAX_EXPANDED_BYTES)
    const bomb = await gzip(`{"schema":"ftw.research.episode/1"${padding}}`)
    expect(bomb.byteLength).toBeLessThan(MAX_COMPRESSED_BYTES)

    const response = await post(key, bomb)
    expect(response.status).toBe(413)
    expect(await errorOf(response)).toContain('4 MiB')
  })

  it('refuses a body that is not gzip, and gzip that is not JSON', async () => {
    const key = newKey()
    const notGzip = await post(key, new TextEncoder().encode('{"schema":"ftw.research.episode/1"}'))
    expect(notGzip.status).toBe(400)
    expect(await errorOf(notGzip)).toBe('body is not gzip')

    const truncated = (await gzip(JSON.stringify(upload(idFor(key))))).subarray(0, 2000)
    expect((await post(key, truncated)).status).toBe(400)

    const notJson = await post(key, await gzip('{"schema":'))
    expect(notJson.status).toBe(400)
    expect(await errorOf(notJson)).toBe('body is not JSON')
  })
})

describe('DELETE /v1', () => {
  it('deletes every episode under the key’s id and leaves other households alone', async () => {
    const mine = newKey()
    const theirs = newKey()
    await send(mine, upload(idFor(mine), [10, 11, 12]))
    await send(theirs, upload(idFor(theirs), [10]))

    const first = await erase(mine)
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ deleted: 3 })
    expect(await storedKeys(idFor(mine))).toEqual([])
    expect(await storedKeys(idFor(theirs))).toHaveLength(1)

    const second = await erase(mine)
    expect(second.status).toBe(200)
    expect(await second.json()).toEqual({ deleted: 0 })
  })

  it('deletes past one listing page', async () => {
    const key = newKey()
    const id = idFor(key)
    await Promise.all(
      Array.from({ length: 1005 }, (_, i) => env.EPISODES.put(`v1/${id}/e${i}.json.gz`, 'x'))
    )
    const response = await erase(key)
    expect(await response.json()).toEqual({ deleted: 1005 })
    expect(await storedKeys(id)).toEqual([])
  })

  it('needs the bearer key', async () => {
    const response = await worker.fetch(new Request(URL_V1, { method: 'DELETE' }), env)
    expect(response.status).toBe(401)
  })
})

describe('other routes', () => {
  it('says what this endpoint is at /', async () => {
    const response = await worker.fetch(new Request('https://research.ftw.energy/'), env)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/plain')
    expect(await response.text()).toContain('FTW research uploads')
  })

  it('serves the schema it checks against', async () => {
    const response = await worker.fetch(
      new Request('https://research.ftw.energy/schema/research-episode-v1.schema.json'),
      env
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(schemaFile)
  })

  it('answers 404 to anything else', async () => {
    for (const [method, path] of [
      ['GET', '/v1'],
      ['PUT', '/v1'],
      ['POST', '/'],
      ['GET', '/v2'],
      ['GET', '/schema/'],
    ] as const) {
      const response = await worker.fetch(
        new Request(`https://research.ftw.energy${path}`, { method }),
        env
      )
      expect(response.status, `${method} ${path}`).toBe(404)
      expect(await errorOf(response)).toBe('not found')
    }
  })
})

describe('the forbidden key walk', () => {
  it('finds a key in objects inside arrays inside objects, ignoring case', () => {
    expect(findForbiddenKey({ a: [{ b: [{ c: { LATITUDE: 1 } }] }] })).toBe('LATITUDE')
    expect(findForbiddenKey([[[{ Hostname: 'box' }]]])).toBe('Hostname')
    expect(findForbiddenKey({ forecast_issues: { '0': { email: null } } })).toBe('email')
  })

  it('matches whole keys only', () => {
    expect(findForbiddenKey({ south_deg: 55.5, west_deg: 13, ip_count: 1, serials: [] })).toBeNull()
  })

  it('ignores values: only keys are names', () => {
    expect(findForbiddenKey({ drivers: ['serial', 'ip', 'token'] })).toBeNull()
  })

  it('survives nesting deeper than any call stack', () => {
    let deep: unknown = { mac: 'aa:bb' }
    for (let i = 0; i < 200_000; i++) deep = [deep]
    expect(findForbiddenKey(deep)).toBe('mac')
  })

  it('never forbids a key the schema itself names', () => {
    const named = new Set<string>()
    const pending: unknown[] = [schemaFile]
    while (pending.length > 0) {
      const node = pending.pop()
      if (typeof node !== 'object' || node === null) continue
      const properties = (node as { properties?: Record<string, unknown> }).properties
      for (const name of Object.keys(properties ?? {})) named.add(name.toLowerCase())
      pending.push(...Object.values(node))
    }
    expect(named.size).toBeGreaterThan(50)
    expect(FORBIDDEN_KEYS.filter((key) => named.has(key))).toEqual([])
  })
})

import { applyD1Migrations, env as cloudflareEnv, reset, type D1Migration } from 'cloudflare:test'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../src/index.ts'
import { collectUsage, parseUsage, usageKeys } from '../src/usage.ts'
import { fleetBattery, installationEstimate, parseFleet, collectFleet } from '../src/fleet.ts'
import { collectEnergy, energyFields, parseEnergy, type EnergyDay, type PublicEnergyFeed } from '../src/energy.ts'
import { collectGitHub } from '../src/github.ts'
import { ingestRelay } from '../src/relay.ts'
import { pruneStoredData, retentionCutoffs, utcDayCutoff } from '../src/retention.ts'
import { collectSiteTraffic } from '../src/site.ts'
import { dashboardData, publicFleet } from '../src/store.ts'
import type { AppEnv, RelayIngestBody } from '../src/types.ts'

interface TestEnv extends AppEnv {
  TEST_MIGRATIONS: D1Migration[]
}

const env = cloudflareEnv as unknown as TestEnv
const secret = '0123456789abcdef0123456789abcdef'

beforeEach(async () => {
  await reset()
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('project stats Worker', () => {
  it('serves a strict public shell and an empty source-backed response', async () => {
    const page = await worker.fetch(new Request('https://stats.ftw.energy/'), env)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(page.headers.get('x-frame-options')).toBe('DENY')
    const html = await page.text()
    expect(html).toContain('FTW development and energy.')
    expect(html).toContain('Project at a glance')
    expect(html).toContain('What this page covers')
    expect(html).toContain('Daily counts stay hidden while the public sample is small.')

    const response = await worker.fetch(new Request('https://stats.ftw.energy/api/public'), env)
    const data = await response.json<Record<string, any>>()
    expect(response.status).toBe(200)
    expect(data.mode).toBe('public')
    expect(data.github.repositories).toEqual([])
    expect(data.fleet).toMatchObject({
      state: 'empty',
      reports_30d: null,
      minimum: 5,
      observed: { ftw_versions: [], drivers: [] },
    })
    expect(data.relay_status).toEqual({
      state: 'empty',
      observed_at: null,
      meaning: 'export heartbeat only; no relay load or user counts',
    })
    expect(data.relay_activity).toMatchObject({
      state: 'empty',
      rooms_band: null,
      sockets_band: null,
      frames_band: null,
      bytes_band: null,
    })
  })

  it('fails the private view closed without a verified Access token', async () => {
    const api = await worker.fetch(new Request('https://stats.ftw.energy/api/admin'), env)
    const page = await worker.fetch(new Request('https://stats.ftw.energy/admin'), env)
    expect(api.status).toBe(403)
    expect(page.status).toBe(403)
  })

  it('names pending repositories and excludes removed repositories from current totals and history', async () => {
    const now = new Date().toISOString()
    await env.DB.batch(['ftw', 'ftwdb'].flatMap((repo) => [
      env.DB.prepare(`INSERT INTO github_snapshots
        (repo, captured_hour, captured_at, stars, forks, watchers, open_prs, draft_prs,
         dependency_prs, open_issues, merged_prs_30d, closed_issues_30d, contributors, private)
        VALUES (?, ?, ?, 7, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`).bind(repo, now, now),
      env.DB.prepare(`INSERT INTO github_traffic_daily
        (repo, date, views, unique_visitors, clones, unique_cloners, observed_at)
        VALUES (?, ?, 9, 0, 0, 0, ?)`).bind(repo, now.slice(0, 10), now),
    ]))
    const data = await dashboardData({ ...env, GITHUB_REPOS: 'ftw,ftw-cloud,ftw-app' }, false) as Record<string, any>
    expect(data.coverage.repositories).toEqual(['ftw', 'ftw-cloud', 'ftw-app'])
    expect(data.coverage.pending_repositories).toEqual(['ftw-cloud', 'ftw-app'])
    expect(data.coverage.cloud.state).toBe('pending')
    expect(data.coverage.fleet.source).toBe('relay.ftw.energy')
    expect(data.github.totals.stars).toBe(7)
    expect(data.github.totals.views_14d).toBe(9)
    expect(JSON.stringify(data.github)).not.toContain('ftwdb')
  })

  it('counts reach for open-source repositories only and work for every repository', async () => {
    const now = new Date().toISOString()
    const snapshot = (repo: string, stars: number, merged: number, isPrivate: number | null) => env.DB.prepare(`INSERT INTO github_snapshots
        (repo, captured_hour, captured_at, stars, forks, watchers, open_prs, draft_prs,
         dependency_prs, open_issues, merged_prs_30d, closed_issues_30d, contributors, private)
        VALUES (?, ?, ?, ?, 2, 0, 1, 0, 0, 0, ?, 0, 1, ?)`).bind(repo, now, now, stars, merged, isPrivate)
    const traffic = (repo: string, views: number) => env.DB.prepare(`INSERT INTO github_traffic_daily
        (repo, date, views, unique_visitors, clones, unique_cloners, observed_at)
        VALUES (?, ?, ?, 0, 0, 0, ?)`).bind(repo, now.slice(0, 10), views, now)
    await env.DB.batch([snapshot('ftw', 20, 30, 0), snapshot('ftw-cloud', 1, 12, 1), snapshot('ftw-app', 5, 4, null), traffic('ftw', 9), traffic('ftw-cloud', 40)])
    const data = await dashboardData({ ...env, GITHUB_REPOS: 'ftw,ftw-cloud,ftw-app' }, false) as Record<string, any>
    expect(data.coverage.open_source).toEqual(['ftw'])
    expect(data.coverage.closed_source).toEqual(['ftw-cloud'])
    expect(data.github.repositories.map((r: Record<string, unknown>) => r['private'])).toEqual([false, true, null])
    expect(data.github.totals).toMatchObject({ stars: 20, forks: 2, views_14d: 9, merged_prs_30d: 46, open_prs: 3, contributor_identities: 3 })
    expect(data.github.history.map((r: Record<string, unknown>) => r['repo'])).toEqual(['ftw'])
    expect(data.github.traffic.map((r: Record<string, unknown>) => r['repo'])).toEqual(['ftw'])
  })

  it('opens the private API only after checking the Access signature, issuer and audience', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
    const publicJwk = await exportJWK(publicKey)
    const token = await new SignJWT({ type: 'app', email: 'operator@ftw.energy' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://test.cloudflareaccess.com')
      .setAudience('test-audience')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
      expect(url.href).toBe('https://test.cloudflareaccess.com/cdn-cgi/access/certs')
      return githubResponse({ keys: [{ ...publicJwk, alg: 'RS256', use: 'sig', kid: 'test-key' }] })
    })

    const response = await worker.fetch(
      new Request('https://stats.ftw.energy/api/admin', {
        headers: { 'cf-access-jwt-assertion': token },
      }),
      env
    )
    const data = await response.json<Record<string, unknown>>()
    expect(response.status).toBe(200)
    expect(data['mode']).toBe('private')
    expect(data).toHaveProperty('relay')
    expect(data).toHaveProperty('collectors')
  })

  it('accepts a signed aggregate relay body and withholds a small public fleet', async () => {
    const now = new Date()
    const earlier = new Date(now.getTime() - 60_000)
    const earlierPayload = relayPayload(earlier, 1)
    await sendRelay(earlierPayload, earlier)
    const payload = relayPayload(now, 1)
    payload.relay.uptime_seconds = 360
    payload.relay.frames_routed = 1540
    payload.relay.bytes_routed = 2_005_000
    const response = await sendRelay(payload, now)
    expect(response.status).toBe(204)

    const stored = await env.DB.prepare(
      'SELECT rooms, sockets FROM relay_snapshots ORDER BY observed_at DESC LIMIT 1'
    ).first<{ rooms: number; sockets: number }>()
    expect(stored).toEqual({ rooms: 2, sockets: 3 })

    const publicResponse = await worker.fetch(new Request('https://stats.ftw.energy/api/public'), env)
    const data = await publicResponse.json<Record<string, any>>()
    expect(data.fleet).toMatchObject({ state: 'withheld', reports_30d: null, minimum: 5 })
    expect(data.fleet.observed).toEqual({ ftw_versions: [], drivers: [] })
    expect(data.fleet.dimensions).toEqual({})
    expect(JSON.stringify(data.fleet)).not.toContain('v1.16.1-beta.22')
    expect(JSON.stringify(data.fleet)).not.toContain('easee_cloud')
    expect(JSON.stringify(data.fleet)).not.toContain('SE3')
    expect(JSON.stringify(data.fleet)).not.toContain('5-15')
    expect(JSON.stringify(data.fleet)).not.toContain('0-1m')
    expect(data.relay_status).toMatchObject({ state: 'reporting', observed_at: now.toISOString() })
    expect(data.relay_activity).toMatchObject({
      state: 'reporting',
      observed_at: now.toISOString(),
      rooms_band: '<10',
      sockets_band: '<10',
      frames_band: '1k–9.9k',
      bytes_band: '1–9 MB',
    })
    for (const field of ['rooms', 'sockets', 'frames_routed', 'bytes_routed', 'latest', 'series']) {
      expect(JSON.stringify(data.relay_activity)).not.toContain('"' + field + '"')
    }
    expect(data.freshness.relay).toBe(now.toISOString())
    expect(data.freshness.fleet).toBe(now.toISOString())
  })

  it('shows only version and driver labels whose own count reaches the minimum', async () => {
    const now = new Date()
    const payload = relayPayload(now, 20)
    payload.fleet.days[0]!.channels = { beta: 4, unknown: 16 }
    payload.fleet.days[0]!.ftw_versions = { 'common-version': 15, 'rare-version': 4, 'other-version': 1 }
    payload.fleet.days[0]!.drivers = { easee_cloud: 15, solis: 4, modbus: 1 }
    await sendRelay(payload, now)

    const response = await worker.fetch(new Request('https://stats.ftw.energy/api/public'), env)
    const data = await response.json<Record<string, any>>()
    expect(data.fleet.reports_30d).toBe(20)
    expect(data.fleet.days[0].reports).toBe(20)
    expect(data.fleet.dimensions.channels).toEqual({ unknown: 16 })
    expect(data.fleet.dimensions.ftw_versions).toEqual({ 'common-version': 15 })
    expect(data.fleet.dimensions.drivers).toEqual({ easee_cloud: 15 })
    expect(data.fleet.observed).toEqual({
      ftw_versions: ['common-version'],
      drivers: ['easee_cloud'],
    })
    for (const label of ['rare-version', 'other-version', 'solis', 'modbus']) {
      expect(JSON.stringify(data.fleet)).not.toContain(label)
    }
  })

  it('counts driver labels that match inherited Object keys', async () => {
    const now = new Date()
    const payload = relayPayload(now, 20)
    payload.fleet.days[0]!.drivers = JSON.parse('{"__proto__":10,"constructor":10}') as Record<string, number>
    await sendRelay(payload, now)

    const response = await worker.fetch(new Request('https://stats.ftw.energy/api/public'), env)
    const data = await response.json<Record<string, any>>()

    expect(Object.prototype.hasOwnProperty.call(data.fleet.dimensions.drivers, '__proto__')).toBe(true)
    expect(Object.prototype.hasOwnProperty.call(data.fleet.dimensions.drivers, 'constructor')).toBe(true)
    expect(data.fleet.dimensions.drivers['__proto__']).toBe(10)
    expect(data.fleet.dimensions.drivers['constructor']).toBe(10)
    expect(data.fleet.observed.drivers).toEqual(['__proto__', 'constructor'])
  })

  it('uses exactly 30 UTC dates in the public fleet window at midday', () => {
    const nowMs = Date.parse('2026-08-16T12:00:00.000Z')
    expect(utcDayCutoff(nowMs, 30, true)).toBe('2026-07-18')
    const days = Array.from({ length: 31 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 6, 17 + index)).toISOString().slice(0, 10)
      return {
        date,
        reports: 1,
        ftw_versions: {},
        channels: {},
        drivers: {},
        battery_kwh: {},
        price_zones: {},
        install_age: {},
        observed_at: `${date}T12:00:00.000Z`,
      }
    })

    const fleet = publicFleet(days, 1, nowMs) as Record<string, any>
    expect(fleet.reports_30d).toBe(30)
    expect(fleet.days).toHaveLength(30)
    expect(fleet.days[0].date).toBe('2026-07-18')
    expect(fleet.days.at(-1).date).toBe('2026-08-16')
  })

  it('rejects a changed body after it has been signed', async () => {
    const now = new Date()
    const payload = relayPayload(now, 1)
    const body = JSON.stringify(payload)
    const timestamp = String(Math.floor(now.getTime() / 1000))
    const signature = await sign(timestamp, body)
    const changed = body.replace('"rooms":2', '"rooms":3')
    const response = await worker.fetch(
      new Request('https://stats.ftw.energy/api/ingest/relay', {
        method: 'POST',
        body: changed,
        headers: {
          'content-type': 'application/json',
          'x-ftw-timestamp': timestamp,
          'x-ftw-signature': `v1=${signature}`,
        },
      }),
      env
    )
    expect(response.status).toBe(401)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM relay_snapshots').first('count')).toBe(0)
  })

  it('does not let a replayed older fleet snapshot replace newer daily totals', async () => {
    const now = new Date()
    const earlier = new Date(now.getTime() - 60_000)
    const olderPayload = relayPayload(earlier, 1)
    const newerPayload = relayPayload(now, 2)

    expect((await ingestRelay(await relayRequest(olderPayload, earlier), env, earlier.getTime())).status).toBe(204)
    expect((await ingestRelay(await relayRequest(newerPayload, now), env, now.getTime())).status).toBe(204)
    expect((await ingestRelay(await relayRequest(olderPayload, earlier), env, now.getTime())).status).toBe(204)

    const stored = await env.DB.prepare('SELECT reports, observed_at FROM fleet_daily')
      .first<{ reports: number; observed_at: string }>()
    expect(stored).toEqual({ reports: 2, observed_at: now.toISOString() })
  })

  it('rejects expired signatures, stale observations and oversized bodies', async () => {
    const now = new Date()
    const expired = new Date(now.getTime() - 301_000)
    const stale = new Date(now.getTime() - 15 * 60_000 - 1)

    expect(
      (await ingestRelay(await relayRequest(relayPayload(now, 1), expired), env, now.getTime())).status
    ).toBe(401)
    expect(
      (await ingestRelay(await relayRequest(relayPayload(stale, 1), now), env, now.getTime())).status
    ).toBe(400)
    expect(
      (
        await ingestRelay(
          new Request('https://stats.ftw.energy/api/ingest/relay', {
            method: 'POST',
            body: 'x'.repeat(256 * 1024 + 1),
          }),
          env,
          now.getTime()
        )
      ).status
    ).toBe(413)
  })

  it('deletes fleet aggregates outside the 90 UTC-day window during ingest', async () => {
    const now = new Date('2026-08-16T12:00:00.000Z')
    await env.DB.prepare(
      `INSERT INTO fleet_daily (date, reports, dimensions_json, observed_at)
       VALUES (?, ?, ?, ?)`
    )
      .bind('2026-05-18', 1, '{}', '2026-05-18T12:00:00.000Z')
      .run()

    expect((await ingestRelay(await relayRequest(relayPayload(now, 1), now), env, now.getTime())).status).toBe(204)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM fleet_daily').first('count')).toBe(1)
    expect(await env.DB.prepare('SELECT date FROM fleet_daily').first('date')).toBe('2026-08-16')
  })

  it('deletes every stored series outside its declared retention window', async () => {
    const nowMs = Date.parse('2026-08-16T12:00:00.000Z')
    expect(retentionCutoffs(nowMs)).toEqual({
      githubSnapshots: '2026-05-18T12:00:00.000Z',
      githubTraffic: '2026-07-18',
      githubDiscovery: '2026-07-18',
      siteTraffic: '2026-08-09',
      relaySnapshots: '2026-05-18T12:00:00.000Z',
      fleetDaily: '2026-05-19',
      collectorRuns: '2026-05-18T12:00:00.000Z',
      cloudOps: '2026-05-18T12:00:00.000Z',
    })

    await env.DB.batch([
      ...['2026-05-17T12:00:00.000Z', '2026-05-18T12:00:00.000Z'].map((captured) =>
        env.DB
          .prepare(
            `INSERT INTO github_snapshots
              (repo, captured_hour, captured_at, stars, forks, watchers, open_prs, draft_prs,
               dependency_prs, open_issues, merged_prs_30d, closed_issues_30d, contributors)
             VALUES ('ftw', ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)`
          )
          .bind(captured, captured)
      ),
      ...['2026-07-17', '2026-07-18'].map((date) =>
        env.DB
          .prepare(
            `INSERT INTO github_traffic_daily
              (repo, date, views, unique_visitors, clones, unique_cloners, observed_at)
             VALUES ('ftw', ?, 0, 0, 0, 0, ?)`
          )
          .bind(date, `${date}T12:00:00.000Z`)
      ),
      ...['2026-07-17', '2026-07-18'].map((date) =>
        env.DB
          .prepare(
            `INSERT INTO github_referrers (repo, date, referrer, visits, unique_visitors)
             VALUES ('ftw', ?, 'github.com', 0, 0)`
          )
          .bind(date)
      ),
      ...['2026-07-17', '2026-07-18'].map((date) =>
        env.DB
          .prepare(
            `INSERT INTO github_paths (repo, date, path, title, views, unique_visitors)
             VALUES ('ftw', ?, '/', 'FTW', 0, 0)`
          )
          .bind(date)
      ),
      ...['2026-08-08', '2026-08-09'].map((date) =>
        env.DB
          .prepare(
            `INSERT INTO site_traffic_daily
              (date, hostname, requests, visits, response_bytes, sample_interval, observed_at)
             VALUES (?, 'app.ftw.energy', 0, 0, 0, 1, ?)`
          )
          .bind(date, `${date}T12:00:00.000Z`)
      ),
      ...['2026-05-17T12:00:00.000Z', '2026-05-18T12:00:00.000Z'].map((observed) =>
        env.DB
          .prepare(
            `INSERT INTO relay_snapshots
              (observed_at, received_at, uptime_seconds, rooms, sockets, frames_routed, bytes_routed)
             VALUES (?, ?, 0, 0, 0, 0, 0)`
          )
          .bind(observed, observed)
      ),
      ...['2026-05-18', '2026-05-19'].map((date) =>
        env.DB
          .prepare(
            `INSERT INTO fleet_daily (date, reports, dimensions_json, observed_at)
             VALUES (?, 0, '{}', ?)`
          )
          .bind(date, `${date}T12:00:00.000Z`)
      ),
      ...['2026-05-17T12:00:00.000Z', '2026-05-18T12:00:00.000Z'].map((finished) =>
        env.DB
          .prepare(
            `INSERT INTO collector_runs (source, started_at, finished_at, ok, detail)
             VALUES (?, ?, ?, 1, 'test')`
          )
          .bind(`source:${finished}`, finished, finished)
      ),
      ...['2026-05-18T11:00:00.000Z', '2026-05-18T12:00:00.000Z'].map((hour) =>
        env.DB
          .prepare(
            `INSERT INTO cloud_ops_hours (shard, hour, seconds, starts, counters_json, gauges_json, latency_json, observed_at)
             VALUES ('s1', ?, 3600, 0, '{}', '{}', '{}', ?)`
          )
          .bind(hour, hour)
      ),
      env.DB.prepare(`INSERT INTO cloud_ops_days (id, observed_at, fleet_json, energy_json) VALUES (1, '2026-05-18T11:00:00.000Z', '[]', '[]')`),
    ])

    await pruneStoredData(env.DB, nowMs)

    for (const table of [
      'github_snapshots',
      'github_traffic_daily',
      'github_referrers',
      'github_paths',
      'site_traffic_daily',
      'relay_snapshots',
      'fleet_daily',
      'collector_runs',
      'cloud_ops_hours',
    ]) {
      expect(await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first('count')).toBe(1)
    }
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM cloud_ops_days').first('count')).toBe(0)
  })

  it('rejects fields that could turn an aggregate into an identity log', async () => {
    const now = new Date()
    const payload = relayPayload(now, 1) as RelayIngestBody & { gateway_id?: string }
    payload.gateway_id = 'box-7'
    const response = await sendRelay(payload, now)
    expect(response.status).toBe(400)
  })

  it('collects repository work and reach from bounded GitHub responses', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
      calls.push(url.pathname + url.search)
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer github-test-token')

      if (url.pathname === '/repos/srcfl/ftw') {
        return githubResponse({
          stargazers_count: 14,
          forks_count: 9,
          subscribers_count: 2,
          pushed_at: '2026-08-14T11:00:00Z',
          private: true,
        })
      }
      if (url.pathname === '/repos/srcfl/ftw/pulls') {
        return githubResponse([
          { draft: true, user: { login: 'fredde', type: 'User' } },
          { draft: false, user: { login: 'dependabot[bot]', type: 'Bot' } },
        ])
      }
      if (url.pathname === '/repos/srcfl/ftw/issues') {
        return githubResponse([{ number: 1 }, { number: 2, pull_request: {} }])
      }
      if (url.pathname === '/repos/srcfl/ftw/contributors') {
        return githubResponse([{ login: 'fredde' }, { login: 'dependabot[bot]' }])
      }
      if (url.pathname === '/search/issues') {
        return githubResponse({ total_count: url.searchParams.get('q')?.includes('is:merged') ? 8 : 5 })
      }
      if (url.pathname === '/repos/srcfl/ftw/releases') {
        return githubResponse([
          { tag_name: 'v2.3.2', published_at: '2026-08-01T18:00:00Z', draft: false, prerelease: false },
          { tag_name: 'v1.16.1-beta.22', published_at: '2026-08-13T18:00:00Z', draft: false, prerelease: true },
          { tag_name: 'unpublished', published_at: '2026-08-14T18:00:00Z', draft: true },
        ])
      }
      return new Response(null, { status: 404 })
    })

    await collectGitHub(env, false, Date.UTC(2026, 7, 14, 12))
    const row = await env.DB.prepare('SELECT * FROM github_snapshots WHERE repo = ?')
      .bind('ftw')
      .first<Record<string, unknown>>()
    expect(row).toMatchObject({
      stars: 14,
      forks: 9,
      watchers: 2,
      open_prs: 2,
      draft_prs: 1,
      dependency_prs: 1,
      open_issues: 1,
      merged_prs_30d: 8,
      closed_issues_30d: 5,
      contributors: 2,
      latest_release: 'v1.16.1-beta.22',
      private: 1,
    })
    expect(calls).toHaveLength(7)
  })

  it('collects 7 complete days of server-side site traffic without visitor ids', async () => {
    const now = new Date()
    now.setUTCHours(12, 0, 0, 0)
    const nowMs = now.getTime()
    const todayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    const firstDay = new Date(todayMs - 7 * 86400000).toISOString().slice(0, 10)
    const lastDay = new Date(todayMs - 86400000).toISOString().slice(0, 10)
    const trafficWindows: Array<{ start: string; end: string }> = []
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.cloudflare.com/client/v4/graphql')
      const headers = new Headers(init?.headers)
      expect(headers.get('authorization')).toBe('Bearer cloudflare-analytics-test-token')
      const body = JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> }
      expect(body.variables.zoneTag).toBe('0123456789abcdef0123456789abcdef')
      expect(body.variables.hostname).toBe('app.ftw.energy')
      const start = body.variables.start!
      const end = body.variables.end!
      expect(Date.parse(end) - Date.parse(start)).toBe(86400000)
      trafficWindows.push({ start, end })
      expect(body.query.match(/httpRequestsAdaptiveGroups/g) ?? []).toHaveLength(1)
      expect(body.query).toContain('orderBy: [datetimeHour_ASC]')
      expect(body.query).toContain('clientRequestHTTPHost: $hostname')
      expect(body.query).toContain('dimensions { datetimeHour }')
      const index = Math.floor(
        (Date.parse(start) - Date.parse(`${firstDay}T00:00:00Z`)) / 86400000
      )
      const date = start.slice(0, 10)
      const traffic = [
        {
          count: 100 + index,
          avg: { sampleInterval: index === 6 ? 5 : 1 },
          sum: { visits: index + 1, edgeResponseBytes: 1000 * (index + 1) },
          dimensions: { datetimeHour: `${date}T12:00:00Z` },
        },
      ]
      return githubResponse({ data: { viewer: { zones: [{ traffic }] } }, errors: null })
    })

    await collectSiteTraffic(env, nowMs)

    expect(trafficWindows).toHaveLength(7)
    const starts = trafficWindows.map((window) => window.start).sort()
    expect(starts[0]).toBe(`${firstDay}T00:00:00Z`)
    expect(starts.at(-1)).toBe(`${lastDay}T00:00:00Z`)

    const rows = await env.DB.prepare(
      'SELECT date, requests, visits, response_bytes, sample_interval FROM site_traffic_daily ORDER BY date'
    ).all<Record<string, unknown>>()
    expect(rows.results).toHaveLength(7)
    expect(rows.results[0]).toMatchObject({ date: firstDay, requests: 100, visits: 1 })
    expect(rows.results.at(-1)).toMatchObject({
      date: lastDay,
      requests: 106,
      visits: 7,
      response_bytes: 7000,
      sample_interval: 5,
    })

    const response = await worker.fetch(new Request('https://stats.ftw.energy/api/public'), env)
    const data = await response.json<Record<string, any>>()
    expect(data.site).toMatchObject({
      state: 'visible',
      meaning: 'Cloudflare visits, not users or unique people',
      sampled: true,
      totals: { visits_7d: 28, requests_7d: 721, response_bytes_7d: 28000 },
    })
    expect(JSON.stringify(data.site)).not.toContain('visitor_id')
  })

  it('stores a safe cause when Cloudflare rejects an expensive GraphQL query', async () => {
    vi.stubGlobal('fetch', async () =>
      githubResponse({
        data: null,
        errors: [
          {
            message:
              'zone 0123456789abcdef0123456789abcdef cannot request a time range wider than 1d but your query time range spans 2w',
          },
        ],
      })
    )

    await expect(collectSiteTraffic(env, Date.UTC(2026, 7, 16, 12))).rejects.toMatchObject({
      name: 'CloudflareGraphQLError',
    })

    const run = await env.DB.prepare(
      'SELECT ok, detail FROM collector_runs WHERE source = ? ORDER BY finished_at DESC LIMIT 1'
    )
      .bind('site:ftw.energy')
      .first<{ ok: number; detail: string }>()
    expect(run).toEqual({ ok: 0, detail: 'graphql-query-limit' })
    expect(JSON.stringify(run)).not.toContain('0123456789abcdef0123456789abcdef')
  })

  it('retries site traffic on the hourly schedule', async () => {
    let siteCalls = 0
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
      if (url.hostname === 'cloud.ftw.energy' && url.pathname === '/v1/fleet/public') return Response.json(fleetView(Date.now()))
      if (url.hostname === 'cloud.ftw.energy' && url.pathname === '/v1/energy/public') return Response.json(energyView(Date.now()))
      if (url.hostname === 'cloud.ftw.energy') return Response.json(usageView(Date.now()))
      if (url.hostname === 'api.cloudflare.com') {
        siteCalls += 1
        return githubResponse({ data: { viewer: { zones: [{ traffic: [] }] } }, errors: null })
      }
      if (url.pathname === '/repos/srcfl/ftw') {
        return githubResponse({
          stargazers_count: 0,
          forks_count: 0,
          subscribers_count: 0,
          pushed_at: null,
          private: false,
        })
      }
      if (
        url.pathname === '/repos/srcfl/ftw/pulls' ||
        url.pathname === '/repos/srcfl/ftw/issues' ||
        url.pathname === '/repos/srcfl/ftw/contributors'
      ) {
        return githubResponse([])
      }
      if (url.pathname === '/search/issues') return githubResponse({ total_count: 0 })
      if (url.pathname === '/repos/srcfl/ftw/releases') return githubResponse([])
      return new Response(null, { status: 404 })
    })

    await worker.scheduled(
      { cron: '23 * * * *', scheduledTime: Date.UTC(2026, 7, 16, 9, 23), noRetry() {} },
      env
    )

    expect(siteCalls).toBe(7)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM site_traffic_daily').first('count')).toBe(7)
    const run = await env.DB.prepare(
      'SELECT ok, detail FROM collector_runs WHERE source = ? ORDER BY finished_at DESC LIMIT 1'
    )
      .bind('site:ftw.energy')
      .first<{ ok: number; detail: string }>()
    expect(run).toEqual({ ok: 1, detail: '7-day traffic window' })
  })
})

it('keeps six-repo snapshots, daily traffic and public Cloud feeds within separate 50-request budgets', async () => {
  const repos=['ftw','device-drivers','ftw-cloud','ftw-app','ftw-webapp','ftw-web']
  let requests=0
  vi.stubGlobal('fetch',async(input:RequestInfo|URL)=>{
    if(++requests>50) throw new Error('Too many subrequests.')
    const url=new URL(typeof input==='string'?input:input instanceof URL?input:input.url)
    if(url.hostname==='api.cloudflare.com') return Response.json({data:{viewer:{zones:[{traffic:[]}]}},errors:null})
    if(url.hostname==='cloud.ftw.energy') return url.pathname==='/v1/stats'
      ? new Response(null,{status:503,headers:{'FTW-Statistics-State':'disabled'}})
      : url.pathname==='/v1/energy/public' ? Response.json(energyView(Date.now())) : Response.json(fleetView(Date.now()))
    if(url.pathname==='/search/issues') return Response.json({total_count:0})
    if(url.pathname.endsWith('/traffic/views')) return Response.json({views:[]})
    if(url.pathname.endsWith('/traffic/clones')) return Response.json({clones:[]})
    if(url.pathname.includes('/traffic/')) return Response.json([])
    if(url.pathname==='/repos/srcfl/ftw/issues' && url.searchParams.get('page')==='1') return Response.json(Array.from({length:100},(_,number)=>({number})))
    if(url.pathname.split('/').length===4) return Response.json({stargazers_count:0,forks_count:0,subscribers_count:0,pushed_at:null,private:false})
    return Response.json([])
  })
  const all={...env,GITHUB_REPOS:repos.join(',')}
  for(const [cron,count] of [['3 * * * *',43],['23 * * * *',10],['17 0 * * *',24]] as const){
    requests=0
    await worker.scheduled({cron,scheduledTime:Date.now(),noRetry(){}},all)
    expect(requests).toBe(count)
  }
  const runs=await env.DB.prepare('SELECT source,ok FROM collector_runs').all<{source:string;ok:number}>()
  expect(runs.results).toHaveLength(17)
  expect(runs.results.every(r=>r.ok===1)).toBe(true)
})

function relayPayload(now: Date, reports: number): RelayIngestBody {
  return {
    schema: 'ftw.relay-stats/1',
    observed_at: now.toISOString(),
    relay: {
      uptime_seconds: 300,
      rooms: 2,
      sockets: 3,
      frames_routed: 40,
      bytes_routed: 5000,
    },
    fleet: {
      schema: 'ftw.fleet-stats/1',
      meaning: 'reports, not unique boxes',
      days: [
        {
          date: now.toISOString().slice(0, 10),
          reports,
          ftw_versions: { 'v1.16.1-beta.22': reports },
          channels: { beta: reports },
          drivers: { easee_cloud: reports },
          battery_kwh: { '5-15': reports },
          price_zones: { SE3: reports },
          install_age: { '0-1m': reports },
        },
      ],
    },
  }
}

async function sendRelay(payload: unknown, now: Date): Promise<Response> {
  return worker.fetch(await relayRequest(payload, now), env)
}

async function relayRequest(payload: unknown, signedAt: Date): Promise<Request> {
  const body = JSON.stringify(payload)
  const timestamp = String(Math.floor(signedAt.getTime() / 1000))
  const signature = await sign(timestamp, body)
  return new Request('https://stats.ftw.energy/api/ingest/relay', {
    method: 'POST',
    body,
    headers: {
      'content-type': 'application/json',
      'x-ftw-timestamp': timestamp,
      'x-ftw-signature': `v1=${signature}`,
    },
  })
}

async function sign(timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${timestamp}.${body}`)
  )
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function githubResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function usageView(now: number) {
  const end = Math.floor(now / 3600_000) * 3600_000
  return { schema: 'ftw.project-usage/1', observed_at: new Date(now).toISOString(), window_start: new Date(end-24*3600_000).toISOString(), window_end: new Date(end).toISOString(), minimum: 20,
    installations: {state:'visible',value:20,homes:20}, metrics:Object.fromEntries(usageKeys.map(k=>[k,{state:'visible',value:20000,homes:20}])) }
}
describe('Cloud usage cells', () => {
  it('shows policy review as a pause without inventing zero usage', async () => {
    const now = Date.now()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, {status:503,headers:{'FTW-Statistics-State':'disabled'}})))
    await collectUsage(env, now)
    const data = await dashboardData(env, false, now)
    expect(data['usage']).toMatchObject({state:'paused'})
    expect(data['coverage']).toMatchObject({cloud:{state:'paused'}})
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_snapshots').first('n')).toBe(0)
  })
  it('collects only validated public cells and exposes the saved source', async () => {
    const now=Date.UTC(2026,9,17,12,3), view=usageView(now)
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(view)))
    await collectUsage(env,now)
    const data=await dashboardData(env,false,now)
    expect(data['usage']).toMatchObject({state:'connected',installations:{value:20}})
    expect(JSON.stringify(data['usage'])).not.toContain('statsId')
  })
  it('rejects small, stale or extra household fields without saving them', async () => {
    const now=Date.UTC(2026,9,17,12,3)
    const small=usageView(now);small.metrics['pv_rated_w']!.homes=19
    expect(()=>parseUsage(small,now)).toThrow()
    expect(()=>parseUsage({...usageView(now),home:'secret'},now)).toThrow()
    expect(()=>parseUsage(usageView(now-3*3600_000),now)).toThrow()
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({...usageView(now),home:'secret'})))
    await expect(collectUsage(env,now)).rejects.toThrow()
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_snapshots').first('n')).toBe(0)
  })
})

function fleetView(now: number) {
 const end=Math.floor(now/86400_000)*86400_000
 return {schema:'ftw.fleet-public/1',meaning:'reports, not unique boxes',minimum:10,observed_at:new Date(now).toISOString(),days:[22,20,23,22,22,26,21].map((reports,i)=>({date:new Date(end-(7-i)*86400_000).toISOString().slice(0,10),reports,ftw_versions:{},channels:{},drivers:{},battery_kwh:{},price_zones:{},install_age:{}}))}
}
describe('installation estimates',()=>{
 it('uses seven complete days and never adds overlapping sources or today',()=>{
  const now=Date.UTC(2026,9,17,13);const v=fleetView(now)
  expect(installationEstimate(v.days,now,v.observed_at,'cloud')).toMatchObject({state:'estimated',value:22,reports:156,window_start:'2026-10-10',window_end:'2026-10-16'})
  expect(installationEstimate(v.days.slice(1),now,v.observed_at,'cloud')).toMatchObject({state:'insufficient',value:null})
 })
 it('rejects small public cells and extra household fields before storage',()=>{
  const now=Date.UTC(2026,9,17,13);const v=fleetView(now)
  expect(parseFleet(v,now)).toEqual(v)
  v.days[0]!.drivers={privateDriver:1} as {}
  expect(()=>parseFleet(v,now)).toThrow()
  expect(()=>parseFleet({...fleetView(now),home:'secret'},now)).toThrow()
 })
 it('takes a Cloud group size of 5 and holds each day and label to it',()=>{
  const now=Date.UTC(2026,9,23,13);const v={...fleetView(now),minimum:5}
  v.days[0]!.reports=5;v.days[0]!.drivers={easee_cloud:5}
  expect(parseFleet(v,now)).toEqual(v)
  v.days[0]!.drivers={easee_cloud:4}
  expect(()=>parseFleet(v,now)).toThrow('small fleet label')
  v.days[0]!.drivers={};v.days[0]!.reports=4
  expect(()=>parseFleet(v,now)).toThrow('small fleet count')
  expect(parseFleet({...fleetView(now),minimum:1},now).minimum).toBe(1)
  expect(()=>parseFleet({...fleetView(now),minimum:3},now)).toThrow('invalid public fleet')
 })
 it('collects the safe Cloud feed independently of hourly energy approval',async()=>{
  const now=Date.UTC(2026,9,17,13)
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(fleetView(now))))
  await collectFleet(env,now)
  const data=await dashboardData(env,false,now)
  expect(data['installation_estimate']).toMatchObject({value:22,source:'cloud.ftw.energy'})
  expect(data['coverage']).toMatchObject({fleet:{state:'connected'}})
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(null,{status:503,headers:{'FTW-Statistics-State':'disabled'}})))
  await expect(collectUsage(env,now)).resolves.toBeUndefined()
 })
})


function energyView(now: number): PublicEnergyFeed {
 const today=Math.floor(now/86400_000)*86400_000
 const days:EnergyDay[]=Array.from({length:27},(_,i)=>{
  const date=new Date(today-(4+i)*86400_000).toISOString().slice(0,10)
  if (i===0) return {date,reports:7,pv_generation_kwh:84,grid_import_kwh:210,grid_export_kwh:30,battery_charge_kwh:63,battery_discharge_kwh:56,vehicle_charge_kwh:20}
  if (i===1) return {date,reports:5,pv_generation_kwh:60,grid_import_kwh:150,grid_export_kwh:20,battery_charge_kwh:45,battery_discharge_kwh:40,vehicle_charge_kwh:0}
  return {date,reports:null,...Object.fromEntries(energyFields.map(k=>[k,null]))} as EnergyDay
 })
 return {schema:'ftw.energy-public/1',meaning:'daily reports, not homes',minimum:5,observed_at:new Date(now).toISOString(),days}
}
describe('anonymous daily energy reports',()=>{
 it('accepts only closed days with five or more reports and nothing else',()=>{
  const now=Date.UTC(2026,9,24,9);const v=energyView(now)
  expect(parseEnergy(v,now)).toEqual(v)
  const bad=(f:(x:ReturnType<typeof energyView>)=>void,message:string)=>{const x=energyView(now);f(x);expect(()=>parseEnergy(x,now)).toThrow(message)}
  bad(x=>{(x as unknown as Record<string,unknown>)['home']='secret'},'invalid public energy')
  bad(x=>{x.minimum=3},'invalid public energy')
  bad(x=>{x.meaning='homes'},'invalid public energy')
  bad(x=>{x.observed_at=new Date(now-3*3600_000).toISOString()},'invalid energy window')
  bad(x=>{x.days[0]!.reports=4},'small energy count')
  bad(x=>{x.days[2]!.pv_generation_kwh=3},'small energy count')
  bad(x=>{x.days[0]!.pv_generation_kwh=7001},'invalid energy sum')
  bad(x=>{x.days[0]!.grid_export_kwh=-1},'invalid energy sum')
  bad(x=>{x.days[0]!.grid_export_kwh=1.5},'invalid energy sum')
  bad(x=>{(x.days[0] as Record<string,unknown>)['home']='a'},'invalid energy day')
  bad(x=>{x.days[0]!.date=new Date(now-3*86400_000).toISOString().slice(0,10)},'invalid energy day')
  bad(x=>{x.days[1]!.date=x.days[0]!.date},'invalid energy day')
 })
 it('takes the earlier clock, so a feed stamped ahead cannot close a day early',async()=>{
  const now=Date.UTC(2026,9,24,22,30), ahead=Date.UTC(2026,9,25,0,30)
  // Stamped ahead, Cloud lists 2026-10-21, which a box may still name here.
  expect(energyView(ahead).days[0]!.date).toBe('2026-10-21')
  expect(()=>parseEnergy(energyView(ahead),now)).toThrow('invalid energy day')
  expect(parseEnergy(energyView(now),now).days[0]!.date).toBe('2026-10-20')
 })
 it('reads dates and the stamp only as strings',()=>{
  const now=Date.UTC(2026,9,24,9)
  const stamp=energyView(now); (stamp as unknown as Record<string,unknown>)['observed_at']=[stamp.observed_at]
  expect(()=>parseEnergy(stamp,now)).toThrow('invalid energy window')
  const date=energyView(now); (date.days[0] as Record<string,unknown>)['date']=[date.days[0]!.date]
  expect(()=>parseEnergy(date,now)).toThrow('invalid energy day')
 })
 it('takes a sum Cloud withheld and leaves it out of the window',async()=>{
  const now=Date.UTC(2026,9,24,9);const v=energyView(now)
  v.days[0]!.vehicle_charge_kwh=null
  expect(parseEnergy(v,now)).toEqual(v)
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(v)))
  await collectEnergy(env,now)
  const data=await dashboardData(env,false,now) as Record<string,any>
  expect(data['energy_reports'].latest.vehicle_charge_kwh).toBeNull()
  expect(data['energy_reports'].window).toMatchObject({days:2,vehicle_charge_kwh:0,vehicle_charge_days:1,pv_generation_kwh:144,pv_generation_days:2})
 })
 it('says a feed is stale after 48 hours, on its own clock',async()=>{
  const now=Date.UTC(2026,9,24,9);const v=energyView(now)
  for (const d of v.days){d.reports=null;for(const k of energyFields)d[k]=null}
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(v)))
  await collectEnergy(env,now)
  const fresh=await dashboardData(env,false,now+47*3600_000) as Record<string,any>
  expect(fresh['energy_reports']).toMatchObject({state:'withheld',stale:false})
  const later=await dashboardData(env,false,now+49*3600_000) as Record<string,any>
  expect(later['energy_reports']).toMatchObject({state:'withheld',stale:true,observed_at:v.observed_at})
  expect(later['freshness']['cloud_energy']).toBe(v.observed_at)
 })
 it('shows the newest public day and the window, labelled as reports',async()=>{
  const now=Date.UTC(2026,9,24,9)
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json(energyView(now))))
  await collectEnergy(env,now)
  const data=await dashboardData(env,false,now) as Record<string,any>
  expect(data['energy_reports']).toMatchObject({state:'connected',meaning:'daily reports, not homes',minimum:5,
   latest:{date:'2026-10-20',reports:7,pv_generation_kwh:84},
   window:{days:2,first:'2026-10-19',last:'2026-10-20',reports:12,pv_generation_kwh:144,vehicle_charge_kwh:20}})
  const page=await worker.fetch(new Request('https://stats.ftw.energy/'),env)
  expect(await page.text()).toContain('Daily energy reports')
 })
 it('waits for a Cloud that does not serve the route yet, and stores nothing invalid',async()=>{
  const now=Date.UTC(2026,9,24,9)
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('not found',{status:404})))
  await expect(collectEnergy(env,now)).resolves.toBeUndefined()
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue(Response.json({...energyView(now),home:'secret'})))
  await expect(collectEnergy(env,now)).rejects.toThrow()
  expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_energy_view').first('n')).toBe(0)
  const data=await dashboardData(env,false,now) as Record<string,any>
  expect(data['energy_reports']).toMatchObject({state:'pending',latest:null})
 })
})

describe('Cloud collector redirects in the Workers runtime', () => {
  it.each([['usage', collectUsage], ['fleet', collectFleet], ['energy', collectEnergy]] as const)(
    '%s uses a valid edge Request and rejects a redirect without storing it',
    async (_name, collect) => {
      const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(input, init)
        expect(request.redirect).toBe('manual')
        return new Response(null, {status: 302, headers: {location: 'https://other.example/feed'}})
      })
      vi.stubGlobal('fetch', send)
      await expect(collect(env)).rejects.toThrow('unavailable')
      expect(send).toHaveBeenCalledTimes(1)
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_snapshots').first('n')).toBe(0)
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_fleet_view').first('n')).toBe(0)
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_energy_view').first('n')).toBe(0)
    }
  )
})

it('counts every report when the minimum is one', () => {
  const now = Date.UTC(2026, 10, 8, 12)
  const date = new Date(now - 86_400_000).toISOString().slice(0, 10)
  const empty = { ftw_versions: {}, channels: {}, drivers: { 'sma_pv@1.1.1': 1 }, battery_kwh: { '12': 1 }, price_zones: { SE3: 1 }, install_age: {} }
  const view = publicFleet([{ date, reports: 1, ...empty } as never], 1, now) as { state: string; reports_30d: number; dimensions: { drivers: unknown } }
  expect(view.state).not.toBe('withheld')
  expect(view.reports_30d).toBe(1)
  expect(JSON.stringify(view.dimensions.drivers)).toContain('sma_pv@1.1.1')
})

it('sums the battery the newest public day of reports names, as a floor while old reports give ranges', () => {
  const day = (date: string, reports: number | null, battery_kwh: Record<string, number>) => ({ date, reports, battery_kwh })
  const feed = (days: ReturnType<typeof day>[]) => ({ schema: 'ftw.fleet-public/1' as const, minimum: 1, meaning: 'reports, not unique boxes', observed_at: '2026-11-12T09:00:00Z', days })
  expect(fleetBattery(null)).toMatchObject({ state: 'pending', kwh: null })
  expect(fleetBattery(feed([day('2026-11-10', 3, { '9': 3 }), day('2026-11-11', 18, { '10': 2, '15-30': 1, '170': 1, '20': 8, '21': 1, '30+': 2, '40': 1, none: 2 })])))
    .toEqual({ state: 'visible', meaning: 'configured battery capacity in one day of reports, not homes', date: '2026-11-11', reports: 18, kwh: 486, floor: true, exact: 13, ranged: 3, none: 2 })
  expect(fleetBattery(feed([day('2026-11-11', 2, { '10': 1, '21': 1 }), day('2026-11-12', null, {})]))).toMatchObject({ date: '2026-11-11', kwh: 31, floor: false, exact: 2, ranged: 0 })
})

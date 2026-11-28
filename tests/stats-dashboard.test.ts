import { afterEach, describe, expect, it, vi } from 'vitest'
import { dashboardDocument } from '../stats/src/dashboard.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.innerHTML = ''
})

async function render(privateView = false, extra: Record<string, unknown> = {}) {
  const now = Date.now()
  const hoursAgo = (hours: number) => new Date(now - hours * 3600_000).toISOString()
  const data = {
    mode: privateView ? 'private' : 'public',
    generated_at: hoursAgo(0),
    coverage: { repositories: ['ftw', 'device-drivers', 'ftw-cloud', 'ftw-app', 'ftw-webapp', 'ftw-web'], pending_repositories: ['ftw-cloud', 'ftw-app', 'ftw-web'] },
    freshness: { github: hoursAgo(6), github_traffic: hoursAgo(6), site: hoursAgo(0), fleet: hoursAgo(1), relay: hoursAgo(0) },
    github: { repositories: [{ repo: 'ftw', latest_release: 'v0.144.1-beta.1' }, { repo: 'ftw-cloud' }], totals: { stars: 21 }, history: [{repo:'ftw',date:'2026-10-15',stars:20},{repo:'ftw',date:'2026-10-16',stars:21},{repo:'ftw',date:'2026-10-17',stars:21},{repo:'ftw-cloud',date:'2026-10-17',stars:1}], traffic:[{repo:'ftw',date:'2026-10-16',views:9}] },
    site: { hostname: 'app.ftw.energy', totals: { visits_7d: 227 } },
    fleet: { state: 'withheld', minimum: 10, reports_30d: null, days: [] },
    relay_activity: { state: 'reporting', rooms_band: '10–99' },
    relay: { state: 'visible', latest: { rooms: 17, sockets: 20, observed_at: hoursAgo(0) } },
  }
  Object.assign(data, extra)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(data)))
  const html = dashboardDocument(privateView).html
  document.documentElement.innerHTML = html
  const script = document.querySelector('script')!.textContent!
  new Function(script)()
  await vi.waitFor(() => expect(document.getElementById('stars')!.textContent).toBe('21'))
}

describe('stats dashboard coverage', () => {
  it('distinguishes a seven-day installation estimate from paused energy collection', async () => {
    await render(false, {
      installation_estimate: {state:'estimated',value:22,reports:156,days:7,window_start:'2026-10-10',window_end:'2026-10-16',source:'cloud.ftw.energy'},
      usage: {state:'paused'},
    })
    expect(document.getElementById('overview-installations')!.textContent).toBe('≈ 22')
    expect(document.getElementById('installation-period')!.textContent).toContain('2026-10-10 to 2026-10-16')
    expect(document.getElementById('installation-method')!.textContent).toContain('not people or all-time installs')
    expect(document.getElementById('usage-age')!.textContent).toBe('Waiting for review')
    expect(document.getElementById('usage-note')!.textContent).toContain('off pending privacy review')
    expect(document.getElementById('usage-power')!.textContent).toBe('—')
  })

  it('shows the whole configured stack, names missing sources and keeps relay load out of the public view', async () => {
    await render()
    const rows = document.querySelectorAll('#repositories tr')
    expect(rows).toHaveLength(6)
    expect(document.querySelector('#repositories a[href="https://github.com/srcfl/ftw-app"]')).not.toBeNull()
    expect(document.querySelector('#repositories a[href="https://github.com/srcfl/ftw-cloud"]')).not.toBeNull()
    expect(rows[3]!.textContent).toContain('Awaiting first collection')
    expect(rows[0]!.textContent).toContain('v0.144.1-beta.1')
    expect(document.getElementById('site-hostname')!.textContent).toBe('app.ftw.energy')
    expect(document.getElementById('relay-section')!.hidden).toBe(true)
    expect(document.getElementById('coverage-title')!.parentElement!.parentElement!.parentElement!.textContent).toContain('App Store installs are not collected')
    expect(document.getElementById('overview-installations')!.textContent).toBe('—')
    expect(document.querySelectorAll('#star-chart circle')).toHaveLength(3)
    expect(document.querySelectorAll('#star-chart polyline')).toHaveLength(2)
    expect(document.querySelector('#traffic-chart .bar-wrap')!.getAttribute('title')).toContain('1/2 repos')
    expect(document.getElementById('fleet-source')!.textContent).toContain('retired relay')
  })

  it('names closed repositories without linking them and counts reach from the open ones', async () => {
    await render(false, {
      coverage: { repositories: ['ftw', 'ftw-cloud'], open_source: ['ftw'], closed_source: ['ftw-cloud'], pending_repositories: [] },
      github: { repositories: [{ repo: 'ftw', private: false, stars: 21 }, { repo: 'ftw-cloud', private: true, stars: 1, merged_prs_30d: 47 }], totals: { stars: 21, forks: 24 }, history: [], traffic: [] },
    })
    const rows = document.querySelectorAll('#repositories tr')
    expect(rows[0]!.querySelector('a[href="https://github.com/srcfl/ftw"]')).not.toBeNull()
    expect(rows[0]!.textContent).toContain('Core · open source')
    expect(rows[1]!.querySelector('a')).toBeNull()
    expect(rows[1]!.textContent).toContain('Cloud · closed source')
    expect(rows[1]!.querySelectorAll('td')[1]!.textContent).toBe('—')
    expect(rows[1]!.textContent).toContain('47')
    expect(document.getElementById('overview-forks')!.textContent).toBe('24 forks · 1 open-source repos')
    expect(document.getElementById('coverage-repos')!.textContent).toContain('Open source: ftw. Closed source: ftw-cloud.')
    expect(document.querySelector('.hero .eyebrow')!.textContent).not.toBe('OPEN SOURCE ENERGY')
  })

  it('shows the battery and the current fleet from FTW Cloud daily reports', async () => {
    await render(false, {
      fleet_battery: { state: 'visible', date: '2026-11-11', reports: 18, kwh: 486, floor: true, exact: 13, ranged: 3, none: 2 },
      fleet_current: { observed_at: new Date().toISOString(), days: [
        { date: '2026-11-10', reports: 15, ftw_versions: {}, drivers: {}, price_zones: {} },
        { date: '2026-11-11', reports: 18, ftw_versions: { 'v0.163.0-beta.1': 14 }, drivers: { 'easee_cloud@1.4.1': 7, pixii: 2 }, price_zones: { SE3: 11 } },
      ] },
    })
    expect(document.getElementById('overview-battery')!.textContent).toBe('≥ 486')
    expect(document.getElementById('overview-battery-note')!.textContent).toBe('kWh · 18 reports on 2026-11-11')
    expect(document.getElementById('battery-method')!.textContent).toContain('counted at its low end')
    expect(document.getElementById('fleet-title')!.textContent).toBe('Daily fleet reports')
    expect(document.getElementById('fleet-total')!.textContent).toBe('18')
    expect(document.getElementById('fleet-source')!.textContent).toContain('FTW Cloud')
    const chips = [...document.querySelectorAll('#fleet-dimensions .chip')].map((chip) => chip.textContent)
    expect(chips).toContain('Easee 1.4.1 · 7')
    expect(chips).toContain('Pixii · 2')
    expect(chips).toContain('SE3 · 11')
    expect(chips.some((chip) => chip!.startsWith('v2.'))).toBe(false)
  })

  it('says why hourly cells and daily energy are still empty', async () => {
    const now = new Date().toISOString()
    await render(false, {
      usage: { state: 'connected', minimum: 20, observed_at: now, window_start: '2026-11-11T09:00:00Z', window_end: '2026-11-12T09:00:00Z', installations: { state: 'withheld', value: null, homes: null }, metrics: {} },
      energy_reports: { state: 'withheld', stale: false, minimum: 5, observed_at: now, latest: null, window: null },
    })
    expect(document.getElementById('usage-note')!.textContent).toContain('Fewer than 20 FTW Cloud homes')
    expect(document.getElementById('energy-note')!.textContent).toContain('straight to FTW Cloud')
    expect(document.getElementById('energy-age')!.textContent).not.toBe('Awaiting source')
  })

  it('grades the daily GitHub traffic feed separately from hourly sources', async () => {
    await render()
    const items = [...document.querySelectorAll('#freshness .freshness-item')]
    expect(items.find((item) => item.textContent!.startsWith('Repo traffic'))!.querySelector('.dot.ok')).not.toBeNull()
    // A stale source falls to ink2, as freshness does in the app.
    expect(items.find((item) => item.textContent!.startsWith('GitHub'))!.querySelector('.dot.stale')).not.toBeNull()
    // The hourly usage feed and the daily energy feed each have their own dot.
    expect(items.find((item) => item.textContent!.startsWith('Hourly energy'))!.querySelector('.dot.idle')).not.toBeNull()
    expect(items.find((item) => item.textContent!.startsWith('Daily energy'))!.querySelector('.dot.idle')).not.toBeNull()
    expect(items.some(item => item.textContent!.includes('Legacy'))).toBe(false)
  })

  it('keeps the old relay counters available as private migration diagnostics', async () => {
    await render(true)
    expect(document.getElementById('relay-section')!.hidden).toBe(false)
    expect(document.getElementById('relay-title')!.textContent).toBe('Legacy relay load')
    expect(document.getElementById('relay-rooms')!.textContent).toBe('17')
    expect(document.getElementById('relay-note')!.textContent).toContain('do not measure FTW Cloud')
  })

  it('marks a failed collector as an alarm, not as stale', async () => {
    const at = new Date().toISOString()
    await render(true, { collectors: [{ source: 'github', ok: true, finished_at: at }, { source: 'cloud_ops', ok: false, finished_at: at }] })
    const rows = [...document.querySelectorAll('#collectors li')]
    expect(rows.find((row) => row.textContent!.includes('github'))!.querySelector('.dot.ok')).not.toBeNull()
    expect(rows.find((row) => row.textContent!.includes('cloud_ops'))!.querySelector('.dot.alarm')).not.toBeNull()
  })
})

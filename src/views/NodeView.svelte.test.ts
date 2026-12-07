/* A node's page over a real wire: a SimBox behind the loopback carrier. The
 * chart's pixels are the picture's tests; here is what frames it — the
 * figure in words, the window and what its past adds up to, the chips, the
 * phases, the device's control and the footer. Ported from the live sheet's
 * cases and the iPhone's node view. */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/svelte'
import NodeView from './NodeView.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

class QuietResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= QuietResizeObserver as unknown as typeof ResizeObserver

const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()

/** The chips' choice is kept per viewer, in this browser's storage. */
function stubStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

function connected(): { site: SiteStore; box: SimBox } {
  const box = new SimBox({ now: () => Date.now() })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  return { site, box }
}

async function run(box: SimBox, ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 20) {
    box.tick(20)
    await vi.advanceTimersByTimeAsync(20)
  }
}

const text = (sel: string) => document.querySelector(sel)?.textContent?.trim() ?? null

describe('a node’s page', () => {
  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reads the node in words, never a minus', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    render(NodeView, { props: { site, node: 'battery' } })
    await run(box, 3_000)

    expect(text('.figure')).toMatch(/^\d+(\.\d)?(W|kW)$/)
    expect(text('.word')).toMatch(/^(Charging|Discharging|Resting)$/)
    // The level as a ring beside the figure.
    expect(text('.second')).toMatch(/^\d+%$/)
    expect(document.querySelector('.node')!.textContent).not.toMatch(/-\d/)
    expect(text('.footer')).toMatch(/^ENCRYPTED VIA FTW CLOUD · SUNGROW BATTERY( · READS EVERY \d+ S)?$/)
    site.destroy()
  })

  it('opens on today and says what its past adds up to', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    render(NodeView, { props: { site, node: 'battery' } })
    await run(box, 2_000)

    expect(text('.controls .shows')).toBe('Today')
    expect(text('.summary')).toMatch(/^(≈ )?So far: (≈ )?charged .+kWh · discharged .+kWh/)
    expect((document.querySelector('.today') as HTMLButtonElement).disabled).toBe(true)

    // A step back through time, from the keyboard, and Today returns.
    const slider = document.querySelector<HTMLElement>('[role="slider"]')!
    expect(slider.getAttribute('aria-valuetext')).toBe('Today')
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    await vi.advanceTimersByTimeAsync(20)
    expect(text('.controls .shows')).toBe('Yesterday 18:00 – Today 18:00')
    expect(slider.getAttribute('aria-valuetext')).toBe('Yesterday 18:00 – Today 18:00')
    const today = document.querySelector('.today') as HTMLButtonElement
    expect(today.disabled).toBe(false)
    today.click()
    await vi.advanceTimersByTimeAsync(20)
    expect(text('.controls .shows')).toBe('Today')
    site.destroy()
  })

  it('keeps the chosen series per viewer, and the last one stays', async () => {
    vi.stubGlobal('localStorage', stubStorage())
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    const first = render(NodeView, { props: { site, node: 'battery' } })
    await run(box, 500)

    const chip = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.chip')].find((c) => c.getAttribute('aria-label') === name)!
    expect([...document.querySelectorAll('.chip')].map((c) => c.getAttribute('aria-label'))).toEqual(['Solar', 'Battery', 'Usage', 'Grid'])
    expect(chip('Battery').getAttribute('aria-pressed')).toBe('true')
    chip('Grid').click()
    await vi.advanceTimersByTimeAsync(20)
    expect(localStorage.getItem('ftw.chart.series.battery')).toBe('battery,grid')
    chip('Battery').click()
    chip('Grid').click()
    await vi.advanceTimersByTimeAsync(20)
    // The last series stays on.
    expect(chip('Grid').getAttribute('aria-pressed')).toBe('true')
    first.unmount()

    render(NodeView, { props: { site, node: 'battery' } })
    await vi.advanceTimersByTimeAsync(20)
    expect(chip('Grid').getAttribute('aria-pressed')).toBe('true')
    expect(chip('Battery').getAttribute('aria-pressed')).toBe('false')
    site.destroy()
  })

  it('keeps the phases against the fuse on the grid, and only there', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    const grid = render(NodeView, { props: { site, node: 'grid' } })
    const phases = () => document.querySelector('.phases')
    for (let i = 0; i < 100 && !phases(); i++) await run(box, 20)
    expect(text('.phases .kicker')).toBe('PHASES · FUSE 20 A')
    expect([...phases()!.querySelectorAll('.name')].map((n) => n.textContent)).toEqual(['L1', 'L2', 'L3'])
    // A cell for each tenth of the fuse, and a current with no minus sign.
    expect(phases()!.querySelectorAll('.cells span')).toHaveLength(30)
    expect(phases()!.textContent).not.toMatch(/-\d/)
    grid.unmount()

    render(NodeView, { props: { site, node: 'home' } })
    await run(box, 500)
    expect(phases()).toBeNull()
    // The home has no device of its own: the box calculates it.
    expect(text('.second .fact')).toBe('calculated')
    expect(text('.footer')).toMatch(/^ENCRYPTED VIA FTW CLOUD · CALCULATED/)
    site.destroy()
  })

  it('shows how FTW controls the device, the answer first, and keeps an open receipt through an alarm', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    const api = site.api.bind(site)
    let lost = false
    vi.spyOn(site, 'api').mockImplementation((req) => {
      if (req.path !== '/api/status') return api(req)
      const status = { grid_w: 1000, load_w: 500, drivers: { sungrow: { status: 'ok', bat_w: 1000 } }, control_feedback: [
        lost
          ? { driver: 'sungrow', kind: 'battery', mode: 'planner_arbitrage', status: 'no_contact', reason: 'readings_lost', severity: 'alarm', evidence: 'accepted', readings_fresh: false, actual_w: null }
          : { driver: 'sungrow', kind: 'battery', mode: 'planner_arbitrage', on_plan: true, status: 'following', reason: 'power_observed', severity: 'info', evidence: 'confirmed', readings_fresh: true, actual_w: 1000, confirmed_at_ms: Date.now() },
        { driver: 'easee', kind: 'ev', status: 'no_contact', reason: 'readings_lost', severity: 'alarm', evidence: 'accepted', readings_fresh: false, actual_w: null },
      ] }
      return Promise.resolve({ status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify(status)) })
    })
    render(NodeView, { props: { site, node: 'battery' } })
    await run(box, 4_000)

    const page = document.querySelector('.node')!
    const control = page.querySelector('.control')!
    expect(control.textContent).toContain('Following FTW')
    expect(control.textContent).toContain('Charging 1.0 kW as planned.')
    // Only this node's device.
    expect(control.textContent).not.toContain('easee')
    const evidence = page.querySelector('.control details') as HTMLDetailsElement
    expect(evidence.open).toBe(false)
    evidence.open = true
    lost = true
    await run(box, 3_000)
    expect(page.textContent).toContain('Lost control')
    expect(evidence.open).toBe(true)
    site.destroy()
  })

  it('enlarges the chart on the whole screen and closes again', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site, box } = connected()
    render(NodeView, { props: { site, node: 'solar' } })
    await run(box, 300)

    ;(document.querySelector('button.enlarge') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(20)
    const whole = document.querySelector('[role="dialog"][aria-label="Solar"]')
    expect(whole).not.toBeNull()
    expect(whole!.querySelector('[role="slider"]')).not.toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await vi.advanceTimersByTimeAsync(20)
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    site.destroy()
  })
})

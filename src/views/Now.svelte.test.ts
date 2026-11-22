/* The first screen, on the two honesty switches it owns.
 *
 * The house diagram claims two things a glance cannot check: that moving
 * particles mean power is flowing at this very moment, and that the sentence
 * on the boot screen is a sentence. Both fail silently — a quiet inverter
 * keeps the particles moving over readings a minute old, and a wire enum
 * reads as a fault code on the one screen that promises nothing is wrong.
 *
 * Everything is real: a Session, a SimBox, the loopback carrier and the
 * ring. What the ring is fed is read off the page.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/svelte'
import Now from './Now.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { decodeFrame } from '$lib/protocol/frame'

/** Fixed so the simulated house is the same every run. */
const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()

function ringEl(): HTMLElement | null {
  return document.querySelector('.ring')
}

/** What the ring says, as a person reads it. */
const ringText = () => ringEl()?.textContent?.replace(/\s+/g, ' ').trim() ?? ''

/** Counts every change to the ring's page, so a feed shows up as work. */
function watchRing(): { count: () => number; stop: () => void } {
  let n = 0
  const seen = new MutationObserver((records) => {
    n += records.length
  })
  seen.observe(ringEl()!, { subtree: true, childList: true, characterData: true, attributes: true })
  return {
    count: () => (n += seen.takeRecords().length),
    stop: () => seen.disconnect(),
  }
}

describe('the Now screen', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('speaks about a starting box in words, never the wire token', async () => {
    // The box sends codes; this app owns all prose. boot.phase is a name
    // shared with the box — 'vacuum' is a database being compacted, and on
    // the screen that says nothing is wrong it reads as a fault.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now(), faults: { booting: true } })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Now, { props: { site, active: true } })
    const text = () => document.body.textContent ?? ''
    for (let i = 0; i < 100 && !/starting/i.test(text()); i++) {
      await vi.advanceTimersByTimeAsync(20)
    }

    expect(text()).toMatch(/Your box is starting/i)
    expect(text(), 'a wire token reached the screen').not.toMatch(/\bvacuum\b|\bmigrate\b|\bdrivers\b/i)
    // The progress itself is kept — it is the one number worth showing.
    expect(text()).toMatch(/40\s?%/)
  })

  it('holds the house still when a source goes quiet on a healthy socket', async () => {
    // The case the static switch exists for and phase alone cannot see:
    // connected, streaming, and the inverter went quiet a while ago. Moving
    // particles over those readings claim power is flowing right now.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Now, { props: { site, active: true } })
    for (let i = 0; i < 100 && ringEl()?.dataset.live !== 'true'; i++) await vi.advanceTimersByTimeAsync(20)

    expect(ringEl(), 'the house never drew at all').not.toBeNull()
    expect(ringEl()!.dataset.live, 'a live stream was drawn still').toBe('true')

    box.faults = { ...box.faults, sourceStates: { 'inverter.sungrow': 'stale' } }
    box.tick(1_000)
    await vi.advanceTimersByTimeAsync(100)

    expect(site.session.phase, 'the session moved, so this is not the case under test').toBe(
      'streaming'
    )
    expect(site.srcState).not.toBe('live')
    expect(ringEl()!.dataset.live, 'light kept running over readings that are not current').toBe('false')
  })

  it('does not feed the ring while hidden, and catches up on return', async () => {
    // Now stays mounted behind the other tabs, hidden by the shell. The
    // stream keeps arriving either way; pushing it into a display:none ring
    // at 1 Hz is work nobody can see. Coming back must start from the
    // present, not replay what was skipped.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    const { rerender } = render(Now, { props: { site, active: true } })
    for (let i = 0; i < 100 && !/Usage/.test(ringText()); i++) await vi.advanceTimersByTimeAsync(20)
    await rerender({ active: false })
    await vi.advanceTimersByTimeAsync(20)
    const before = ringText()
    const work = watchRing()

    // An hour of changed power into a view another tab is covering.
    vi.setSystemTime(NOON + 3_600_000)
    for (let i = 0; i < 10; i++) {
      box.tick()
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(work.count(), 'a hidden ring was fed at 1 Hz').toBe(0)
    expect(ringText()).toBe(before)

    await rerender({ active: true })
    await vi.advanceTimersByTimeAsync(20)
    expect(ringText(), 'coming back never caught the view up').not.toBe(before)
    expect(ringEl()!.dataset.live, 'the live view stayed still on return').toBe('true')
    work.stop()
  })

  it('does not touch the ring for an unchanged cadence tick', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    // Exercise the telemetry path; the richer status has its own cadence.
    const serve = box.api.serve.bind(box.api)
    vi.spyOn(box.api, 'serve').mockImplementation(req => req.path === '/api/status'
      ? { status: 503, contentType: 'application/json', body: new TextEncoder().encode('{}') }
      : serve(req))
    const types: string[] = []
    box.onFrame((frame) => types.push(decodeFrame(frame).envelope.t))
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    render(Now, { props: { site, active: true } })
    for (let i = 0; i < 100 && (!/Usage/.test(ringText()) || site.session.phase !== 'streaming'); i++) {
      await vi.advanceTimersByTimeAsync(20)
    }
    await vi.advanceTimersByTimeAsync(20)

    vi.setSystemTime(NOON)
    box.tick(0)
    await vi.advanceTimersByTimeAsync(100)
    const work = watchRing()
    types.length = 0

    vi.setSystemTime(NOON)
    box.tick(0)
    await vi.advanceTimersByTimeAsync(100)

    // Plan, price and API replies may finish loading in parallel with Now.
    // Only these three message types can replace the telemetry being tested.
    const telemetry = types.filter(t => t === 'snap' || t === 'delta' || t === 'tick')
    expect(telemetry, 'the simulator sent changed readings, so this is not a tick').toEqual(['tick'])
    expect(work.count(), 'an unchanged 1 Hz tick changed the ring').toBe(0)

    vi.setSystemTime(NOON + 3_600_000)
    box.tick()
    await vi.advanceTimersByTimeAsync(100)
    expect(work.count(), 'a changed reading did not reach the ring').toBeGreaterThan(0)
    work.stop()
  })

  it('uses fresh telemetry after a status failure and restores details when status recovers', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const box = new SimBox({ now: () => Date.now() })
    const serve = box.api.serve.bind(box.api)
    let failStatus = false
    // The box's snapshot carries a warning on the battery and a house use of
    // its own. Only the snapshot says either, so the ring shows which source
    // drew the house.
    const warning = { driver: 'lynx', kind: 'battery', status: 'not_following', reason: 'setpoint_changed', severity: 'warning', evidence: 'accepted', readings_fresh: true }
    vi.spyOn(box.api, 'serve').mockImplementation(req => {
      if (req.path !== '/api/status') return serve(req)
      if (failStatus) {
        return { status: 503, contentType: 'application/json', body: new TextEncoder().encode('{}') }
      }
      const res = serve(req)
      if ('code' in res) return res
      const body = JSON.parse(new TextDecoder().decode(res.body)) as Record<string, unknown>
      // Copied into this realm's Uint8Array, or the frame encoder sees an
      // array of numbers rather than bytes.
      const bytes = Uint8Array.from(new TextEncoder().encode(JSON.stringify({ ...body, load_w: 12_345, control_feedback: [warning] })))
      return { ...res, body: bytes }
    })
    const marked = () => document.querySelector('[data-node="battery"] .mark') !== null
    const fromSnapshot = () => /12 kW/.test(document.querySelector('[data-node="home"]')?.textContent ?? '')
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    const view = render(Now, { props: { site } })
    for (let i = 0; i < 300 && !marked(); i++) {
      box.tick(20)
      await vi.advanceTimersByTimeAsync(20)
    }
    expect(marked(), 'the box snapshot never reached the ring').toBe(true)
    expect(fromSnapshot()).toBe(true)

    failStatus = true
    for (let i = 0; i < 4; i++) {
      box.tick(1_000)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(site.srcState).toBe('live')
    expect(ringEl()!.dataset.live, 'fresh telemetry should keep moving').toBe('true')
    expect(marked(), 'a stale snapshot still drew the ring').toBe(false)
    expect(fromSnapshot(), 'a stale snapshot still drew the ring').toBe(false)

    failStatus = false
    for (let i = 0; i < 4; i++) {
      box.tick(1_000)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    expect(ringEl()!.dataset.live).toBe('true')
    expect(marked(), 'the recovered snapshot did not reach the ring').toBe(true)
    expect(fromSnapshot()).toBe(true)
    view.unmount()
    site.destroy()
  })

  it('draws the plan strip under the house, and no cards', async () => {
    // Fake timers do not wait for a module to load: the strip's chunk is
    // loaded first, as a warm cache has it, so the wait below is for the box.
    await import('./NowOutlook.svelte')
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no origin'))

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    render(Now, { props: { site, active: true } })
    box.tick(1_000)

    const strip = () => document.querySelector('.strip')
    for (let i = 0; i < 300 && !/ÖRE NOW/.test(strip()?.textContent ?? ''); i++) {
      await vi.advanceTimersByTimeAsync(20)
    }

    expect(strip()?.textContent).toMatch(/NEXT 12 H · TOTAL INCL\. VAT/)
    expect(strip()?.textContent).toMatch(/\d+ ÖRE NOW/)
    // The iPhone's Now: the strip is the plan, the price and the outlook.
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/What FTW does next/)
    expect(text).not.toMatch(/\bLast totals\b|\bSaved\b/)
    expect(document.querySelector('.card.fuse')).toBeNull()
    expect(document.querySelector('ftw-price-chart')).toBeNull()
  })

  it('puts the car under the ring, with its goal and a level FTW only estimates', async () => {
    // The simulated car is plugged in from 17:00 to 07:00 UTC.
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 6, 15, 20, 0, 0))
    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    render(Now, { props: { site, active: true } })

    const row = () => document.querySelector<HTMLButtonElement>('button.car')
    for (let i = 0; i < 300 && !/estimated/.test(row()?.textContent ?? ''); i++) {
      box.tick(20)
      await vi.advanceTimersByTimeAsync(20)
    }
    const text = row()?.textContent?.replace(/\s+/g, ' ') ?? ''
    expect(text).toMatch(/^ ?Car · \d+ % by \d\d:\d\d /)
    expect(text).toMatch(/≈ \d+ % · estimated/)
    // Facts, not a sentence: no headline over the ring, no card above it.
    expect(document.querySelector('.headline')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Car connected|Check charging/)
    // A tap opens the car's own page at its charger, not a sheet over Now.
    row()!.click()
    expect(location.hash).toBe('#/car?charger=carport')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    location.hash = ''
    site.destroy()
  })

  it('says nothing has come yet, and offers to try again and the way back', async () => {
    const site = new SiteStore('test')
    const retry = vi.fn()
    const wayBack = vi.fn()
    render(Now, { props: { site, active: true, retry, wayBack } })
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ')
    expect(text).toContain('Nothing from your box yet')
    expect(text).toContain('This phone keeps trying on its own.')
    const button = (name: RegExp) => [...document.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''))!
    button(/^Try again$/).click()
    expect(retry).toHaveBeenCalledOnce()
    button(/won't let this phone in/).click()
    expect(wayBack).toHaveBeenCalledOnce()
    // No em dashes and no house: the iPhone's words.
    expect(text).not.toMatch(/—|\bhouse\b/)
    site.destroy()
  })
})

/* Now is one page laid out from its pane, as the iPhone's NowPage: the plan
 * holds the foot, the flow the room above. In a window wider than high the
 * two stand side by side; where the flow would not get its least room the
 * page scrolls. */
describe('the page', () => {
  const window0 = { innerWidth: window.innerWidth, innerHeight: window.innerHeight }
  afterEach(() => {
    document.body.replaceChildren()
    Object.assign(window, window0)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** Now in a pane of this size, in a window of that size, once the strip has its code. */
  async function nowIn(pane: { width: number; height: number }, win: { width: number; height: number }) {
    await import('./NowOutlook.svelte')
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no origin'))
    Object.assign(window, { innerWidth: win.width, innerHeight: win.height })
    const main = document.createElement('main')
    Object.defineProperty(main, 'clientWidth', { value: pane.width })
    Object.defineProperty(main, 'clientHeight', { value: pane.height })
    document.body.append(main)
    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    render(Now, { target: main, props: { site, active: true } })
    box.tick(1_000)
    for (let i = 0; i < 300 && !document.querySelector('.strip'); i++) await vi.advanceTimersByTimeAsync(20)
    const page = document.querySelector<HTMLElement>('.now')!
    return { site, page, plan: page.querySelector<HTMLElement>('.plan')! }
  }

  it("holds the foot with the plan and centres the flow over it, on a phone's pane", async () => {
    const { stripPlace, CAR_ROW, STRIP_PLACE } = await import('$lib/format/strip-place')
    const { plotHeight, stripHeight } = await import('$lib/format/strip-place')
    const { site, page, plan } = await nowIn({ width: 375, height: 680 }, { width: 375, height: 812 })
    expect(page.classList.contains('paged')).toBe(true)
    // Exactly the pane, so it never scrolls.
    expect(page.style.height).toBe('680px')
    const car = page.querySelector('.car-row') ? CAR_ROW + STRIP_PLACE.carGap : 0
    const place = stripPlace(680 - STRIP_PLACE.foot, car + stripHeight(20, true), car)
    expect(plan.style.top).toBe(`${place.planTop}px`)
    expect(page.querySelector<HTMLElement>('.flow')!.style.top).toBe(`${place.now.above}px`)
    expect(page.querySelector<HTMLElement>('.ring')!.style.height).toBe(`${place.now.flow}px`)
    // The price row takes its share of what the flow leaves.
    expect(page.querySelector<HTMLElement>('.strip .plot')!.style.height).toBe(`${plotHeight(place.price)}px`)
    site.destroy()
  })

  it('puts the strip where Plan puts it under the dial, at the same height', async () => {
    const { default: PlanPage } = await import('./PlanPage.svelte')
    const { site, page, plan } = await nowIn({ width: 375, height: 680 }, { width: 375, height: 812 })
    // Plan in a pane of the same size, as the other tab.
    const other = document.createElement('main')
    Object.defineProperty(other, 'clientWidth', { value: 375 })
    Object.defineProperty(other, 'clientHeight', { value: 680 })
    document.body.append(other)
    render(PlanPage, { target: other, props: { site } })
    const top = () => other.querySelector<HTMLElement>('.top.placed')
    for (let i = 0; i < 300 && !top()?.querySelector('.strip'); i++) await vi.advanceTimersByTimeAsync(20)
    const px = (v: string) => Number.parseFloat(v)
    const onNow = px(plan.style.top) + (page.querySelector('.car-row') ? 52 + 18 : 0)
    // Plan's content starts 12 px under the bar.
    expect(px(top()!.style.paddingTop) + 12).toBeCloseTo(onNow, 6)
    const plot = (root: ParentNode) => root.querySelector<HTMLElement>('.strip .plot')!.style.height
    expect(plot(other)).toBe(plot(page))
    // The dial takes the room over it, at most 340 px.
    expect(other.querySelector<HTMLElement>('.top.placed .dial')!.style.width).toBe('340px')
    site.destroy()
  })

  it('scrolls where the flow would not get its least room, as zoomed text does', async () => {
    const { site, page, plan } = await nowIn({ width: 375, height: 420 }, { width: 375, height: 560 })
    expect(page.classList.contains('paged')).toBe(false)
    expect(page.style.height).toBe('')
    expect(plan.style.top).toBe('')
    site.destroy()
  })

  it('stands the flow and the plan side by side in a window wider than high', async () => {
    const { site, page } = await nowIn({ width: 1280, height: 668 }, { width: 1280, height: 800 })
    expect(page.classList.contains('wide')).toBe(true)
    expect(page.classList.contains('paged')).toBe(false)
    // The flow takes the pane's height; the strip its tallest price row.
    expect(page.querySelector<HTMLElement>('.ring')!.style.height).toBe(`${668 - 16}px`)
    expect(page.querySelector<HTMLElement>('.strip .plot')!.style.height).toBe(`${(await import('$lib/format/strip-place')).plotHeight(140)}px`)
    site.destroy()
  })
})

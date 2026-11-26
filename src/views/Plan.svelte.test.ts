/* The Plan view, mounted rather than read: the dial and the lanes over
 * Now's strip, the lines under them, the levers at the foot and the mode
 * sheet, against the simulator; and when the view asks the box for its plan
 * and its prices, over a wire that drops and comes back.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, render } from '@testing-library/svelte'
import Plan from './Plan.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { ROLE_VIEWER, type Prices } from '$lib/protocol/messages'

const HOUR_MS = 3_600_000

/** Mid-morning, so tomorrow's rates have not published yet. */
const MORNING = new Date(2026, 6, 15, 9, 0, 0).getTime()

const q = <T extends Element = HTMLElement>(id: string) => document.querySelector(`[data-testid="${id}"]`) as T | null
/** The line under the dial that says when the box planned. */
const planned = () => q('plan-planned')?.textContent ?? ''
const priceRow = () => q('plan-price')

/** Neither Node nor jsdom gives this environment a localStorage. */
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

beforeEach(() => {
  vi.stubGlobal('localStorage', stubStorage())
})

// destroy() the view. Emptying the document leaves $effects and asks
// running; a late {#if} patch then throws Comment is not defined, which
// is how CI went red with every test still green.
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the plan on the page', () => {
  async function mount() {
    vi.spyOn(Date, 'now').mockReturnValue(MORNING)
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(new SimBox({ now: () => MORNING }), { latencyMs: 0 }))
    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(planned() || q('plan-summary')?.nextElementSibling?.textContent).toMatch(/^Planned \d\d:\d\d$/i), { timeout: 2_000 })
    return site
  }

  it('opens on the dial, with the strip, the legend and when the box planned', async () => {
    await mount()
    expect(q('plan-dial')).not.toBeNull()
    // The household's clock, from the box: the sim's home is in Stockholm.
    expect(q('plan-dial')!.getAttribute('aria-valuetext')).toMatch(/^\d\d:\d\d, [\d.]+ öre, Battery /)
    expect(q('plan-style-dial')!.getAttribute('aria-pressed')).toBe('true')
    expect(document.body.textContent).toMatch(/NEXT 12 H/)
    // The sun on the dial is the box's forecast, and the legend names it.
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/sun forecast/))
    // The keys step an hour, and the middle reads that quarter.
    const dial = q('plan-dial')!
    dial.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.waitFor(() => expect(dial.getAttribute('aria-valuenow')).toBe('4'))
    expect(dial.querySelector('.time')!.textContent).toMatch(/^\d\d:\d\d$/)
    expect(dial.querySelector('.doing')!.textContent).toMatch(/CHARGES|DISCHARGES|WAITS/)
    // What the iPhone dropped from Plan is gone.
    expect(document.querySelector('ftw-price-chart')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Fine-tune|Safety limits are the same|FTW used to sell from the battery|Next 12 hours/)
  })

  it('keeps the lanes, once chosen, on this device', async () => {
    await mount()
    q<HTMLButtonElement>('plan-style-lanes')!.click()
    await vi.waitFor(() => expect(q('plan-summary')).not.toBeNull())
    expect(localStorage.getItem('ftw.planStyle')).toBe('lanes')
    expect(q('plan-dial')).toBeNull()
    expect(document.body.textContent).toMatch(/THE WHOLE PLAN/)
    expect(document.body.textContent).toMatch(/Planned \d\d:\d\d/)
    // The battery's level in a row of its own, and the legend says so.
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/battery level/))
    cleanup()

    await mount()
    expect(q('plan-summary'), 'the choice was not kept').not.toBeNull()
  })

  it('says what happens now when the batteries are off the plan', async () => {
    const site = new SiteStore('test')
    vi.spyOn(Date, 'now').mockReturnValue(MORNING)
    const api = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation(async (req) => {
      const answer = await api(req)
      if (req.path !== '/api/status') return answer
      const body = JSON.parse(new TextDecoder().decode(answer.body))
      body.plan_now = { status: 'off_plan', battery_w: -1_200, planned_battery_w: 2_600, why: 'less_solar', pv_w: -400, planned_pv_w: -2_400 }
      return { ...answer, body: new TextEncoder().encode(JSON.stringify(body)) }
    })
    site.connect(new LoopbackCarrier(new SimBox({ now: () => MORNING }), { latencyMs: 0 }))
    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(q('plan-now')).not.toBeNull(), { timeout: 3_000 })
    expect(q('plan-now')!.textContent).toMatch(/Now: discharging 1\.2 kW/)
    expect(q('plan-now')!.textContent).toMatch(/The plan said: charge 2\.6 kW/)
    // The strip stays the plan, and says so.
    expect(document.body.textContent).toMatch(/The plan: /)
  })
})

describe('a viewer on the Plan screen', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(MORNING)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no origin'))
  })

  it('reads the mode in a plain row, with nothing to press', async () => {
    // Not hidden: which mode the house runs in is a reading, and a viewer is
    // entitled to it. What must not happen is a live control the box will
    // refuse — they tap it, watch it fail, and learn that the app lies.
    const site = new SiteStore('test')
    site.connect(
      new LoopbackCarrier(new SimBox({ now: () => MORNING, role: ROLE_VIEWER }), { latencyMs: 0 })
    )
    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(document.querySelector('[data-testid="plan-mode"]')).not.toBeNull(), {
      timeout: 2_000,
    })
    const row = document.querySelector('[data-testid="plan-mode"]')!
    expect(row.tagName, 'a viewer was offered a mode the box would refuse').not.toBe('BUTTON')
    expect(row.textContent).toMatch(/Plan/)
    expect(row.querySelector('svg'), 'a plain row carries no chevron').toBeNull()
    expect(document.querySelector('[data-testid="plan-style-scale"]')).toBeNull()
    expect(document.body.textContent).not.toMatch(/box doesn't support/i)
  })

  it('believes the grant the box sent, not its own expansion of the role', async () => {
    // `hello_ok` carries the role AND that role expanded, and the box sends
    // both on purpose: the role is what a sentence names, the scopes are what
    // a control is checked against. Named owner, and the grant does not carry
    // the mode scope. The box is the authority on that and this screen has
    // to obey it.
    const site = new SiteStore('test')
    site.connect(
      new LoopbackCarrier(
        new SimBox({ now: () => MORNING, scopes: ['ftw.live.read', 'ftw.plan.read'] }),
        { latencyMs: 0 }
      )
    )
    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(document.querySelector('[data-testid="plan-mode"]')).not.toBeNull(), {
      timeout: 2_000,
    })
    expect(
      document.querySelector('[data-testid="plan-mode"]')!.tagName,
      'a control was offered that the grant does not carry'
    ).not.toBe('BUTTON')
  })
})

describe('the Plan screen before the box has answered', () => {
  it('says nothing about what the box supports', async () => {
    // A cold start paints from cache with no carrier yet: `caps` is empty
    // because nobody has asked, not because the box said so. Both sentences
    // under the modes are facts about the box, and neither is known here.
    //
    // This is the bug the sharing screen already had and fixed. The same
    // empty set read as an answer put "this box doesn't support changing how
    // it runs" under every launch, about boxes that run the change perfectly
    // well and had simply not spoken yet.
    const site = new SiteStore('test')
    render(Plan, { props: { site } })
    await Promise.resolve()

    expect(document.body.textContent).not.toMatch(/box doesn't support/i)
    expect(document.body.textContent).not.toMatch(/view-only access/i)
  })
})

/* A plan the box never answers, with the wire still up.
 *
 * The other half of the healing, and the half that had none. A carrier that
 * drops is the loud failure: the phase moves, and everything asked for is
 * asked for again on the way back. Every quieter one leaves the phase exactly
 * where it is — a bulk answer lost on the relay, the eight-second deadline
 * against a box busy replanning, E_BOOTING for the minutes after an update —
 * and one of those used to be terminal for this screen. The sentence stayed
 * up until the tab was closed, promising a load that nothing would ever make.
 *
 * Frame loss rather than a fault switch, because it is the failure that
 * cannot be told apart from the box being slow, and because it leaves the
 * session untouched: still streaming, still counting the box as live.
 */
describe('a plan the box could not answer', () => {
  it('is asked for again on its own, without the session ever moving', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)

    const box = new SimBox({ now: () => Date.now() })
    const carrier = new LoopbackCarrier(box, { latencyMs: 20 })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'plan')
    site.connect(carrier)

    render(Plan, { props: { site } })

    // Streaming, with the first ask on the wire and not yet answered.
    for (let i = 0; i < 50 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(5)
    }
    expect(asked).toHaveBeenCalledTimes(1)

    // Nothing the box sends arrives from here on. The request is already on
    // its way, so what is lost is the answer to it.
    box.faults = { ...box.faults, frameLossRate: 1 }
    await vi.advanceTimersByTimeAsync(9_000)

    // The whole difficulty in one line: as far as the session is concerned
    // nothing has happened, so nothing about the connection is coming back to
    // trigger a fresh ask.
    expect(site.session.phase).toBe('streaming')
    expect(planned(), 'a plan arrived through a wire dropping every frame').not.toMatch(/^PLANNED/)
    expect(document.body.textContent).toMatch(/couldn't get the plan from your box/i)

    box.faults = { ...box.faults, frameLossRate: 0 }
    await vi.advanceTimersByTimeAsync(31_000)

    expect(asked.mock.calls.length, 'nothing ever asked again').toBeGreaterThan(1)
    expect(planned(), 'the plan stayed away against a box that was answering').toMatch(/^PLANNED/)
    // And the sentence goes with it. It said the app would keep trying; this
    // is the line that makes that a description rather than a hope.
    expect(document.body.textContent).not.toMatch(/couldn't get the plan/i)
  })

  it('is asked for again after a mode change whose replan never arrived', async () => {
    // The replan chased after a mode change used to be fetched by the store
    // itself, outside the healing rule. Its ten attempts are spent in thirty
    // seconds; if every one of them was lost, nothing was left to ask again —
    // and the screen kept saying it was still trying while nothing was.
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)

    const box = new SimBox({ now: () => Date.now() })
    const carrier = new LoopbackCarrier(box, { latencyMs: 20 })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'plan')
    site.connect(carrier)

    render(Plan, { props: { site } })

    await vi.waitFor(() => expect(planned()).toMatch(/^PLANNED/), { timeout: 2_000 })
    const beforeChange = asked.mock.calls.length

    // The command itself lands. The wire is cut once the replan it triggers is
    // already travelling, so what goes missing is the answer to it and every
    // answer after — the mode really did change, and the plan for it never
    // arrives.
    await vi.waitFor(() => expect((document.querySelector('[data-testid="plan-mode"]') as HTMLButtonElement | null)?.disabled).toBe(false))
    ;(document.querySelector('[data-testid="plan-mode"]') as HTMLButtonElement).click()
    await vi.waitFor(() => expect(document.querySelector('[data-testid="mode-sheet"]')).not.toBeNull())
    const mode = document.querySelector('[data-testid="mode-choice-self_consumption"]') as HTMLButtonElement
    expect(mode, 'no mode to switch to, so nothing under test happened').toBeTruthy()
    mode.click()

    for (let i = 0; i < 300 && asked.mock.calls.length === beforeChange; i++) {
      await vi.advanceTimersByTimeAsync(2)
    }
    expect(asked.mock.calls.length, 'the mode change asked for no replan at all').toBeGreaterThan(
      beforeChange
    )
    box.faults = { ...box.faults, frameLossRate: 1 }

    // Long enough for all ten attempts to be spent and give up.
    await vi.advanceTimersByTimeAsync(200_000)

    expect(site.session.phase, 'the session moved, so this is not the case under test').toBe(
      'streaming'
    )
    const afterGivingUp = asked.mock.calls.length

    box.faults = { ...box.faults, frameLossRate: 0 }
    await vi.advanceTimersByTimeAsync(16 * 60_000)

    expect(
      asked.mock.calls.length,
      'the replan gave up for good against a box that was answering'
    ).toBeGreaterThan(afterGivingUp)
  })
})

/* The plan and the price window, over a wire that goes away and comes back.
 *
 * Everything here is real — a Session, a SimBox, and the loopback carrier
 * dropping the way a socket drops in the field, keeping its handlers and
 * returning on its own. Nothing is stubbed but the count of asks.
 *
 * The fault this covers was invisible to every other test in the tree: a drop
 * settles the request as a failure at once, the carrier comes back, the phase
 * returns to 'streaming', the box answers everything else — and nothing asked
 * again. The screen kept a sentence promising it would load, for as long as
 * the view stayed open, with no reconnect button anywhere in this app because
 * healing is meant to be automatic.
 *
 * Both asks in the one test because both leave on the same mount and die in
 * the same drop, and because a carrier can only be cut once. The price heal
 * had been covered only by tests that set `session.phase` to 'failed' and back
 * by hand — a path no user takes, and one that passes just as happily against
 * a heal wired to nothing.
 */
describe('a plan and a price window the wire cut short', () => {
  it('arrive on their own once the carrier is back', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(MORNING)

    const box = new SimBox({ now: () => Date.now() })
    // Enough latency that the wire can be cut while the ask is still on it,
    // which is the whole case: at zero the answer is home before anything can
    // go wrong.
    const carrier = new LoopbackCarrier(box, { latencyMs: 20 })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'plan')
    // Counted, not replaced: the box on the other end advertises price.spot
    // and answers price.get, and it is the real answer that draws the chart.
    const askedPrices = vi.spyOn(site, 'prices')
    site.connect(carrier)

    render(Plan, { props: { site } })

    // Streaming, and the first asks on the wire but not yet answered.
    for (let i = 0; i < 50 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(5)
    }
    expect(asked).toHaveBeenCalledTimes(1)
    expect(askedPrices).toHaveBeenCalledTimes(1)

    carrier.drop('wire died')
    await vi.advanceTimersByTimeAsync(50)

    expect(planned(), 'the plan somehow survived the drop').not.toMatch(/^PLANNED/)
    expect(document.body.textContent).toMatch(/couldn't get the plan from your box/i)
    // The price ask died with the wire too. Nothing was ever drawn, so there
    // is no price — which is what makes one appearing below mean something.
    expect(priceRow(), 'the price window somehow survived the drop').toBeNull()

    carrier.restore()
    await vi.advanceTimersByTimeAsync(500)

    expect(site.session.phase).toBe('streaming')
    expect(asked.mock.calls.length, 'nothing asked again once the box was back').toBeGreaterThan(1)
    expect(planned(), 'the plan stayed away against a box that was answering').toMatch(/^PLANNED/)
    expect(document.body.textContent).not.toMatch(/couldn't get the plan/i)

    expect(
      askedPrices.mock.calls.length,
      'nothing asked for prices again once the box was back'
    ).toBeGreaterThan(1)
    expect(priceRow(), 'the price stayed away against a box that was answering').not.toBeNull()
  })
})

/* When the view asks, and for what.
 *
 * The store is real; only the one call under test is replaced, so the two
 * requests can be settled in the order a carrier blip settles them and the
 * clock can be moved without a box in the way.
 */
describe('when the Plan view asks for prices', () => {
  /** A store that believes it is streaming from a box that has prices. */
  function streamingStore() {
    const site = new SiteStore('test')
    site.session = {
      ...site.session,
      phase: 'streaming' as const,
      caps: new Set(['price.spot']),
    }
    return site
  }

  function deferred() {
    let settle!: (p: Prices) => void
    let fail!: (e: Error) => void
    const promise = new Promise<Prices>((res, rej) => {
      settle = res
      fail = rej
    })
    return { promise, settle, fail }
  }

  const WINDOW: Prices = {
    zone: 'SE4',
    currency: 'SEK',
    stale: false,
    slots: [
      { startMs: MORNING, durationMs: HOUR_MS, spotMinor: 40, totalMinor: 137 },
      { startMs: MORNING + HOUR_MS, durationMs: HOUR_MS, spotMinor: 17, totalMinor: 109 },
    ],
  }

  it('asks nothing of a box that does not advertise prices', async () => {
    const site = new SiteStore('test')
    site.session = { ...site.session, phase: 'streaming', caps: new Set(['status.core']) }
    const asked = vi.spyOn(site, 'prices')

    render(Plan, { props: { site } })
    await new Promise((r) => setTimeout(r, 20))

    // An empty price would claim the market went quiet rather than that this
    // house has no price feed.
    expect(asked).not.toHaveBeenCalled()
    expect(priceRow()).toBeNull()
  })

  it('keeps the window inside one bulk frame, however late in the day it is', async () => {
    // Nine in the evening. Local midnight to now plus forty-eight hours is
    // seventy-two hours, which is 288 quarter-hour slots — past the box's
    // wall of roughly 270, so the market truncates and sets stale.
    vi.spyOn(Date, 'now').mockReturnValue(new Date(2026, 6, 15, 21, 0, 0).getTime())
    const site = streamingStore()
    const asked = vi.spyOn(site, 'prices').mockReturnValue(deferred().promise)

    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1))

    const query = asked.mock.calls[0]![0]
    expect(query.toMs - query.fromMs).toBe(48 * HOUR_MS)
    expect(new Date(query.fromMs).getHours()).toBe(0)
  })

  it('asks again when the local day turns over', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 23, 59, 30))
    const site = streamingStore()
    const asked = vi.spyOn(site, 'prices').mockReturnValue(deferred().promise)

    render(Plan, { props: { site } })
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveBeenCalledTimes(1)

    // Past midnight the window on screen is yesterday's, with the NOW marker
    // off the end of it.
    vi.setSystemTime(new Date(2026, 6, 16, 0, 0, 30))
    await vi.advanceTimersByTimeAsync(30_000)

    expect(asked).toHaveBeenCalledTimes(2)
    expect(new Date(asked.mock.calls[1]![0].fromMs).getDate()).toBe(16)
  })

  it("asks again once tomorrow's rates have published", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 13, 30, 0))
    const site = streamingStore()
    const asked = vi.spyOn(site, 'prices').mockReturnValue(deferred().promise)

    render(Plan, { props: { site } })
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveBeenCalledTimes(1)

    // A phone left on the counter all morning is the case this is for: on a
    // LAN carrier the phase may not change for days.
    vi.setSystemTime(new Date(2026, 6, 15, 14, 30, 0))
    await vi.advanceTimersByTimeAsync(30_000)

    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('does not poll in between', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 15, 0, 0))
    const site = streamingStore()
    const asked = vi.spyOn(site, 'prices').mockReturnValue(deferred().promise)

    render(Plan, { props: { site } })
    await vi.advanceTimersByTimeAsync(0)

    // Six hours inside the same day, all of them after publication. Rates
    // move once a day; a round trip every thirty seconds learns nothing.
    for (let i = 0; i < 12; i++) {
      vi.setSystemTime(new Date(2026, 6, 15, 15, 0, 0).getTime() + (i + 1) * 1_800_000)
      await vi.advanceTimersByTimeAsync(30_000)
    }

    expect(asked).toHaveBeenCalledTimes(1)
  })

  it('asks again after a failed ask, and backs off rather than polling', async () => {
    // E_UNAVAILABLE is marked retryable in the contract, and an eight-second
    // timeout against a busy box is the same shape. Neither changes the phase,
    // so before this the view sat on a blank chart until local midnight —
    // ten hours of nothing against a box that would have answered.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 8, 0, 0))
    const site = streamingStore()
    const asked = vi.spyOn(site, 'prices').mockRejectedValue(new Error('E_UNAVAILABLE'))

    render(Plan, { props: { site } })
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveBeenCalledTimes(1)

    // Not at once, and not on the 30-second clock the view already ticks on.
    await vi.advanceTimersByTimeAsync(25_000)
    expect(asked, 'retried before the backoff was up').toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(asked, 'never asked again while the carrier stayed up').toHaveBeenCalledTimes(2)

    // The second wait is longer than the first. A fixed timer here would be a
    // request every thirty seconds at a box that is already struggling.
    await vi.advanceTimersByTimeAsync(40_000)
    expect(asked, 'the wait did not grow').toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(25_000)
    expect(asked).toHaveBeenCalledTimes(3)

    // Five hours of a box that never answers. A 30-second poll would be 600.
    await vi.advanceTimersByTimeAsync(5 * HOUR_MS)
    expect(asked.mock.calls.length, 'the retry became a poll').toBeLessThan(30)

    // And when the box does answer, the price arrives without anything else
    // having to happen. This is what the ceiling is for: five hours of
    // doubling with nothing to stop it puts the next ask hours out, so prices
    // that land at noon would not be believed until the evening.
    const answered = asked.mock.calls.length
    asked.mockResolvedValue({ ...WINDOW, slots: WINDOW.slots.map((s) => ({ ...s, startMs: Date.now() - 60_000 })) })
    await vi.advanceTimersByTimeAsync(20 * 60_000)
    expect(asked.mock.calls.length, 'the backoff grew without a ceiling').toBeGreaterThan(answered)
    await vi.waitFor(() => expect(priceRow()).not.toBeNull())
  })

  it('drops a retry the reconnect has already made redundant', async () => {
    // A failure schedules a wait. The carrier blinks five seconds later, the
    // ask that follows succeeds — and the wait is still running, against a
    // question that has been answered. Harmless, because the generation guard
    // throws the answer away, but it is a bulk round trip spent for nothing
    // and it is not one of the moments the doc above says earns an ask.
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 6, 15, 8, 0, 0))
    const site = streamingStore()
    const streaming = site.session

    const asked = vi
      .spyOn(site, 'prices')
      .mockRejectedValueOnce(new Error('E_UNAVAILABLE'))
      .mockResolvedValue(WINDOW)

    render(Plan, { props: { site } })
    await vi.advanceTimersByTimeAsync(0)
    expect(asked).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5_000)
    site.session = { ...streaming, phase: 'failed' }
    await Promise.resolve()
    site.session = streaming
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2))

    // Well past when the orphaned wait would have come due.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked, 'a retry ran for an ask that had already been answered').toHaveBeenCalledTimes(2)
  })

  it('does not let the older failure or answer take the place of the newer one', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(MORNING)
    const site = streamingStore()
    const streaming = site.session

    const first = deferred()
    const second = deferred()
    const asked = vi
      .spyOn(site, 'prices')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1))

    // The carrier blinks and comes back. The first request is still in
    // flight — nothing settled it.
    site.session = { ...streaming, phase: 'failed' }
    await Promise.resolve()
    site.session = streaming
    await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2))

    second.settle(WINDOW)
    await vi.waitFor(() => expect(priceRow()?.textContent).toMatch(/137/))

    // The superseded request answers late with yesterday's window: the
    // older one must not win because it landed last.
    first.settle({ ...WINDOW, slots: WINDOW.slots.map((s) => ({ ...s, totalMinor: 999 })) })
    await new Promise((r) => setTimeout(r, 20))
    expect(priceRow()?.textContent, 'a superseded answer took the place of the newer one').toMatch(/137/)
  })
})

/* Switching how the house is run.
 *
 * The catalogue split (primary plan vs manual drawer) hid the way back:
 * once Self (manual) was on, nothing said "the plan" in words a person
 * would tap, the selected card did not say it was selected, and every
 * card greying out on send read as the tap having done nothing.
 */
describe('switching how the home is run', () => {
  const q = <T extends Element = HTMLButtonElement>(id: string) => document.querySelector(`[data-testid="${id}"]`) as T | null

  async function mount(opts: { mode?: string; latencyMs?: number } = {}) {
    vi.spyOn(Date, 'now').mockReturnValue(MORNING)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no origin'))
    const box = new SimBox({
      now: () => MORNING,
      ...(opts.mode ? { mode: opts.mode } : {}),
    })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: opts.latencyMs ?? 0 }))
    render(Plan, { props: { site } })
    await vi.waitFor(() => expect(q('plan-mode')?.disabled).toBe(false), { timeout: 2_000 })
    return { box, site }
  }

  async function openSheet() {
    q('plan-mode')!.click()
    await vi.waitFor(() => expect(q('mode-sheet')).not.toBeNull())
    return q<HTMLElement>('mode-sheet')!
  }

  it('opens the mode sheet: the plan with its style and sale, then each manual mode', async () => {
    await mount()
    await vi.waitFor(() => expect(q('plan-style-scale')).not.toBeNull())
    expect(q('plan-mode')!.textContent).toMatch(/Mode\s*Plan/)
    const sheet = await openSheet()
    const text = sheet.textContent ?? ''
    expect(text).toMatch(/How your home is run/)
    expect(text).toMatch(/Charges when cheap, covers the home when dear, and never sells from the battery\./)
    expect(text).toMatch(/← CAREFUL/)
    expect(text).toMatch(/BOLD →/)
    expect(q('mode-style-scale')!.querySelector('.shown')!.textContent).toMatch(/Balanced · Plans with a little margin\./)
    expect(text).toMatch(/Let the battery sell to the grid when it pays/)
    // Not yet asked is the switch off, as the iPhone shows it.
    expect(q<HTMLInputElement>('mode-sells')!.checked).toBe(false)
    expect(q('mode-choice-plan')!.getAttribute('aria-pressed')).toBe('true')
    expect(q('mode-choice-self_consumption')!.textContent).toMatch(/Own use/)
    expect(q('mode-choice-idle')!.textContent).toMatch(/Stop batteries\s*Every battery holds at 0 W/)
    expect(text).toMatch(/A manual mode runs until you choose another\./)
    expect(text).not.toMatch(/Passive arbitrage|Active arbitrage|Planner \(self\)|No plan\./)
    expect(text).not.toMatch(/Each choice goes to your box at once/)
  })

  it('sends a style once, without changing the sale', async () => {
    const { box } = await mount()
    await openSheet()
    const slider = q('mode-style-scale')!.querySelector('[role="slider"]') as HTMLElement
    await vi.waitFor(() => expect(slider.getAttribute('aria-valuenow')).toBe('2'))
    slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.waitFor(() => expect(box.safetyK).toBe(0.15))
    expect(box.batteryExport).toBe('unknown')
    await vi.waitFor(() => expect(q('mode-receipt')!.textContent).toMatch(/The planning style is now Bold\./))
    expect(slider.getAttribute('aria-valuenow')).toBe('3')
  })

  it('marks a tap at once, says so while sending, and closes once the box applied it', async () => {
    const { box } = await mount({ latencyMs: 80 })
    await openSheet()
    q('mode-choice-self_consumption')!.click()
    await Promise.resolve()

    // The box's mode keeps its tick; the row asked for waits beside it.
    expect(q('mode-choice-plan')!.getAttribute('aria-pressed')).toBe('true')
    expect(q('mode-choice-self_consumption')!.textContent).toMatch(/Sending to your box/)
    expect(q('mode-receipt')!.textContent).toMatch(/Sending Own use to your box…/)
    expect(q('mode-choice-idle')!.disabled, 'a second change went while one was on its way').toBe(true)
    expect(box.mode, 'the box confirmed before the UI had anything to show').not.toBe('self_consumption')

    await vi.waitFor(() => expect(box.mode).toBe('self_consumption'))
    await vi.waitFor(() => expect(q('mode-receipt')?.textContent).toMatch(/Your box now runs Own use\./))
    await vi.waitFor(() => expect(q('mode-sheet')).toBeNull(), { timeout: 2_000 })
    expect(q('plan-mode')!.textContent).toMatch(/Your box now runs Own use\.|Own use/)
  })

  it('hands a manual house back to the plan the box maps, selling too', async () => {
    const { box, site } = await mount({ mode: 'self_consumption' })
    await site.command('planner.prefs.set', { battery_export: 'allowed' })
    const sheet = await openSheet()
    expect(q('mode-choice-self_consumption')!.getAttribute('aria-pressed')).toBe('true')
    // The plan's own settings rest while a manual mode runs.
    expect(q<HTMLInputElement>('mode-sells')!.disabled).toBe(true)
    expect(sheet.textContent).not.toMatch(/use the plan/i)
    q('mode-choice-plan')!.click()
    await vi.waitFor(() => expect(box.mode).toBe('planner_arbitrage'))
  })

  it('links the price to the price page', async () => {
    await mount()
    await vi.waitFor(() => expect(q('plan-price')).not.toBeNull())
    expect(q('plan-price')!.getAttribute('href')).toBe('#/price')
    expect(q('plan-price')!.textContent).toMatch(/Electricity price\s*[\d.]+\s*öre\/kWh/)
  })
})


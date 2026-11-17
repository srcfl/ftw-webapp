/* Energy by day, against a box that answers and one that goes quiet.
 *
 * Everything is real — a Session, a SimBox, the loopback carrier dropping the
 * way a socket drops in the field. Only the count of asks is a spy.
 *
 * Two things are pinned here that a passing render would not catch on its own:
 * that the figures add up between the card and the bars under it, and that a
 * screen whose ask the wire cut short fills itself in when the wire comes
 * back. There is no reload button in this app; healing is the code's job.
 */

import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte'
import { tick } from 'svelte'
import Energy from './Energy.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

/** Fixed, so the simulated house has the same week behind it every run. */
const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()

function text(): string {
  return document.body.textContent ?? ''
}

/**
 * The chart chunk is a real `import()`. Fake timers advance a clock; they
 * do not wait for disk. A cold load on a busy runner used to spin 100 fake
 * ticks instantly and throw "the chart was never drawn" with every other
 * test still green. Load it once on real time so `{#await}` is cache.
 */
beforeAll(async () => {
  await import('$vendor/ftw/ftw-bar-chart.js')
})

/**
 * The chart, once it exists and has been fed.
 *
 * The view still `{#await}`s the chunk — that is the product path — and
 * `bind:this` plus the `$effect` that writes `.data` take a tick after the
 * element lands.
 */
async function chartWhenDrawn(): Promise<HTMLElement & { data: { value: number }[] }> {
  for (let i = 0; i < 100; i++) {
    const el = document.querySelector('ftw-bar-chart') as
      | (HTMLElement & { data: { value: number }[] })
      | null
    if (el?.data?.length) return el
    await tick()
    await vi.advanceTimersByTimeAsync(20)
  }
  throw new Error('the chart was never drawn')
}

describe('the energy screen', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('shows the four figures a household came for', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)

    for (const label of ['Used at home', 'Made by solar', 'Bought', 'Sold']) {
      expect(text(), `${label} is missing`).toContain(label)
    }
    // A house with solar and a battery bought some and sold some. Dashes
    // everywhere would render perfectly and mean nothing arrived.
    expect(text()).toMatch(/kWh/)
    expect(text()).not.toMatch(/—\s*—/)
  })

  it('draws bars that add up to the figure above them', async () => {
    // The rule that has bitten this area before: two numbers side by side in
    // different units, or rounded twice. The card is the sum of the bars, and
    // it has to be the sum of the bars a person can read off the chart.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)

    const bars = (await chartWhenDrawn()).data
    expect(bars).toHaveLength(7)

    const sumKwh = bars.reduce((t, b) => t + b.value, 0)
    const card = document.querySelector('.card[aria-pressed="true"] .card-value')
    const shown = Number((card?.textContent ?? '').replace(/[^0-9.]/g, ''))

    // Both sides printed at the same precision the card uses, because that is
    // the comparison a person makes with their eyes.
    expect(shown).toBeCloseTo(Number(sumKwh.toFixed(shown < 10 ? 1 : 0)), 0)
  })

  it('fills in on its own once the carrier is back', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    // Enough latency that the wire can be cut while the ask is still on it.
    const carrier = new LoopbackCarrier(box, { latencyMs: 20 })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'api')
    site.connect(carrier)

    render(Energy, { props: { site } })

    for (let i = 0; i < 60 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(5)
    }
    expect(asked).toHaveBeenCalledTimes(1)

    carrier.drop('wire died')
    await vi.advanceTimersByTimeAsync(50)
    // What the wire did, never what the house did. "Nothing recorded" was one
    // of the accepted answers here, which let a screen report an empty week
    // whenever an ask was cut short.
    expect(text()).toMatch(/out of reach|didn't answer/i)
    expect(text()).not.toMatch(/Nothing recorded/i)

    carrier.restore()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(site.session.phase).toBe('streaming')
    expect(asked.mock.calls.length, 'nothing asked again once the box was back').toBeGreaterThan(1)
    expect((await chartWhenDrawn()).data).toHaveLength(7)
  })

  it('never labels the previous period as today while loading or after a failure, then retries', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const box = new SimBox({ now: () => Date.now() })
    const serve = box.api.serve.bind(box.api)
    let failDaily = false
    vi.spyOn(box.api, 'serve').mockImplementation(req => {
      if (req.path === '/api/energy/daily' && failDaily) {
        return { status: 503, contentType: 'application/json', body: new TextEncoder().encode('{}') }
      }
      return serve(req)
    })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 40 }))
    const view = render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await chartWhenDrawn()).data).toHaveLength(7)
    const week = document.querySelector('.card-value')?.textContent

    failDaily = true
    await fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(screen.getByRole('heading', { name: 'Today' })).toBeTruthy()
    expect(document.querySelector('.card-value')?.textContent, 'week total relabelled as Today').toBe('—')
    expect(document.querySelector('ftw-bar-chart'), 'week bars remained under Today').toBeNull()
    expect(text()).toContain('Reading your box…')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(text()).toContain('Still trying.')
    expect(document.querySelector('.card-value')?.textContent).toBe('—')
    expect(text()).not.toContain('Nothing recorded')

    failDaily = false
    for (let i = 0; i < 32; i++) {
      box.tick(1_000)
      await vi.advanceTimersByTimeAsync(1_000)
    }
    const today = document.querySelector('.card-value')?.textContent
    expect(today).toContain('kWh')
    expect(today).not.toBe(week)
    expect(document.querySelector('ftw-bar-chart')).toBeNull()
    expect(text()).not.toContain('Still trying.')
    expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe('true')
    view.unmount()
    site.destroy()
  })

  it('keeps figures for the same period when its refresh fails', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    const view = render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)
    const chart = await chartWhenDrawn()
    const before = document.querySelector('.card-value')?.textContent
    const serve = box.api.serve.bind(box.api)
    vi.spyOn(box.api, 'serve').mockImplementation(req => req.path === '/api/energy/daily'
      ? { status: 503, contentType: 'application/json', body: new TextEncoder().encode('{}') }
      : serve(req))

    site.setVisible(false)
    await vi.advanceTimersByTimeAsync(20)
    site.setVisible(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(document.querySelector('.card-value')?.textContent).toBe(before)
    expect(chart.data).toHaveLength(7)
    expect(text()).toContain('Last 7 days')
    expect(text()).toContain('Not up to date')
    view.unmount()
    site.destroy()
  })

  it('asks again once the hour turns, on a wire that never drops', async () => {
    // "Today so far" keeps filling all day, and a figure fetched at nine in
    // the morning used to still be the figure at nine in the evening unless
    // the carrier happened to drop or the day turned over. The hour is part
    // of the name the ask is made under, on a clock that ticks — a bare
    // Date.now() in the name re-fires nothing.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'api')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Energy, { props: { site } })
    for (let i = 0; i < 60 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(5)
    }
    await vi.advanceTimersByTimeAsync(200)
    const before = asked.mock.calls.length

    // An hour of quiet streaming — no drop, no midnight.
    for (let i = 0; i < 61; i++) {
      box.tick()
      await vi.advanceTimersByTimeAsync(60_000)
    }

    expect(site.session.phase).toBe('streaming')
    expect(
      asked.mock.calls.length,
      "today's figure froze at the hour it was fetched"
    ).toBeGreaterThan(before)
  })

  it('never says the house recorded nothing before the box has said so', async () => {
    // Three states, not two — the same rule the roster learned the hard way. A
    // period the app has not read is not a period with nothing in it, and the
    // difference matters most to the household whose box is slow to answer:
    // "Nothing recorded for this period yet" is a statement about their home,
    // made from an empty variable.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    // A box that is starting: it answers the handshake, so its capabilities
    // arrive and this section draws — and it sends no readings, so nothing
    // asks for a figure yet. That window is minutes long after an update,
    // which is exactly when a household opens the app to check.
    const box = new SimBox({ now: () => Date.now(), faults: { booting: true } })
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'api')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(2_000)

    expect(site.session.caps.has('api.passthrough'), 'the box never said').toBe(true)
    expect(asked, 'the figures were asked for after all').not.toHaveBeenCalled()
    expect(text(), 'the section never drew').toContain('Used at home')
    expect(text(), 'a period nobody has read was reported as empty').not.toMatch(
      /Nothing recorded/i
    )
  })

  it('draws nothing at all when the box has no passthrough', async () => {
    // Absent means hide, never crash — and never an empty chart, which would
    // claim the house recorded nothing.
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const box = new SimBox({ now: () => Date.now(), faults: { maxProto: 0 } })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))

    render(Energy, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)

    expect(site.session.caps.has('api.passthrough')).toBe(false)
    expect(text()).not.toContain('Used at home')
  })

  it('waits while hidden and catches up when shown', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'api')
    site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 0 }))
    const { rerender } = render(Energy, { props: { site, active: false } })

    await vi.advanceTimersByTimeAsync(1_000)
    expect(site.session.phase).toBe('streaming')
    expect(asked, 'hidden energy figures asked the box').not.toHaveBeenCalled()

    await rerender({ site, active: true })
    for (let i = 0; i < 50 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(20)
    }
    expect(asked, 'energy figures did not catch up when shown').toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).toMatch(/kWh/)

    await rerender({ site, active: false })
    await vi.advanceTimersByTimeAsync(20)
    expect(text(), 'hiding the figures threw away the last answer').toMatch(/kWh/)
  })

  it('waits while the document is hidden and catches up on return', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)

    const site = new SiteStore('test')
    site.setVisible(false)
    const asked = vi.spyOn(site, 'api')
    site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 0 }))
    render(Energy, { props: { site, active: true } })

    await vi.advanceTimersByTimeAsync(1_000)
    expect(site.session.phase).toBe('streaming')
    expect(asked, 'background energy figures asked the box').not.toHaveBeenCalled()

    site.setVisible(true)
    for (let i = 0; i < 50 && asked.mock.calls.length === 0; i++) {
      await vi.advanceTimersByTimeAsync(20)
    }
    expect(asked, 'energy figures did not catch up with the foreground').toHaveBeenCalledTimes(1)
  })
})

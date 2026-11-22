/* History as the iPhone tells it: what the home saved, then today node by
 * node, then the price, against a real Session and SimBox over the loopback
 * carrier. Only the asks are spies. No site id is set, so nothing touches the
 * tile cache. */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/svelte'
import History from './History.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'

/** Fixed so the simulated house has the same day behind it every run. */
const NOON = new Date(2026, 6, 15, 12, 0, 0).getTime()

// jsdom has no ResizeObserver; the savings chart measures its width with one.
class QuietResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= QuietResizeObserver as unknown as typeof ResizeObserver

function connected(): { site: SiteStore; box: SimBox } {
  const box = new SimBox({ now: () => Date.now() })
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  return { site, box }
}

async function until(test: () => boolean, steps = 100): Promise<void> {
  for (let i = 0; i < steps && !test(); i++) await vi.advanceTimersByTimeAsync(20)
}

const titles = () => [...document.querySelectorAll('.row .title')].map((e) => e.textContent?.trim())
const lineOf = (title: string) =>
  [...document.querySelectorAll('.row')]
    .find((r) => r.querySelector('.title')?.textContent?.trim() === title)
    ?.querySelector('.line')

describe('History, as the iPhone tells it', () => {
  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('tells today node by node, in the iPhone’s order and words, then the price', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site } = connected()
    render(History, { props: { site } })

    await until(() => !!lineOf('Grid') && !lineOf('Grid')!.classList.contains('redacted'))

    expect(titles()).toEqual(['Solar', 'Usage', 'Battery', 'Grid', 'Car', 'Electricity price'])
    expect(lineOf('Solar')?.textContent).toMatch(/^Made \d+(\.\d)?\u00a0kWh$/)
    expect(lineOf('Usage')?.textContent).toMatch(/^Used \d+(\.\d)?\u00a0kWh$/)
    expect(lineOf('Battery')?.textContent).toMatch(/^Charged .+kWh · discharged .+kWh$/)
    expect(lineOf('Grid')?.textContent).toMatch(/^Bought .+kWh · sold .+kWh$/)
    // The car from the box's energy ledger: the simulated car charges in the
    // evening, and the test's zone puts the end of yesterday's charge after
    // midnight, so today has some.
    await until(() => /^Charged [1-9]/.test(lineOf('Car')?.textContent ?? ''))
    expect(lineOf('Car')?.textContent).toMatch(/^Charged \d+(\.\d)?\u00a0kWh$/)
    expect(lineOf('Car')?.closest('.row')?.querySelectorAll('.bar').length).toBeGreaterThan(0)

    await until(() => /^Average/.test(lineOf('Electricity price')?.textContent ?? ''))
    expect(lineOf('Electricity price')?.textContent).toMatch(/^Average \d+(\.\d)? öre · lowest \d+(\.\d)? at \d\d:\d\d$/)
    // The row opens the price on today, as the row draws it.
    lineOf('Electricity price')!.closest<HTMLButtonElement>('button')!.click()
    expect(location.hash).toBe('#/price?today')

    // One axis for every strip, and a dated foot, never "now".
    expect([...document.querySelectorAll('.hours span')].map((e) => e.textContent)).toEqual(['00', '06', '12', '18'])
    expect(document.querySelector('.foot')?.textContent).toMatch(/^AS OF \d\d:\d\d$/)

    // No raw minus sign anywhere on the screen.
    expect(document.querySelector('.history')?.textContent).not.toMatch(/-\d|−/)
  })

  it('asks the box for today alone, and the longer periods only once opened', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site } = connected()
    const asked = vi.spyOn(site, 'history')
    render(History, { props: { site } })

    await until(() => asked.mock.calls.length > 0)
    await vi.advanceTimersByTimeAsync(200)
    expect(asked).toHaveBeenCalledTimes(1)
    const query = asked.mock.calls[0]![0]
    expect(query.fromMs).toBe(new Date(NOON).setHours(0, 0, 0, 0))
    expect(query.res).toBe('5m')

    const longer = document.querySelector('details.longer') as HTMLDetailsElement
    expect(longer.open, 'the long charts are not where History opens').toBe(false)
    expect(document.querySelector('button.range')).toBeNull()

    longer.open = true
    longer.dispatchEvent(new Event('toggle'))
    await until(() => !!document.querySelector('button.range'))
    expect(document.querySelector('button.range'), 'the long charts were lost').not.toBeNull()
    await until(() => asked.mock.calls.length > 1)
    expect(asked.mock.calls.length).toBeGreaterThan(1)
  })

  it('holds each row’s shape until the box has said, and never reads a day not told as zero', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const site = new SiteStore('test')
    // The stream's fields are there, the history answer is not yet.
    let release: () => void = () => {}
    vi.spyOn(site, 'history').mockImplementation(
      () => new Promise((resolve) => (release = () => resolve({ resActual: '5m', gaps: [] })))
    )
    site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 0 }))
    render(History, { props: { site } })

    await until(() => !!lineOf('Solar'))
    expect(lineOf('Solar')?.classList.contains('redacted')).toBe(true)
    expect(document.querySelector('[aria-label="Solar, not read yet"]')).not.toBeNull()
    release()
  })

  it('says the savings figure for yesterday, dated, and opens the savings page', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site } = connected()
    render(History, { props: { site } })

    await until(() => document.querySelector('.saved .word')?.textContent === 'Saved yesterday' &&
      !document.querySelector('.saved .held'))
    expect(document.querySelector('.saved .figure')?.textContent).toMatch(/^\d+(\.\d\d)?$/)
    expect(document.querySelector('.saved .unit')?.textContent).toBe('kr')
    expect(document.querySelector('.saved .as-of')?.textContent).toMatch(/^AS OF \d\d:\d\d$/)

    ;(document.querySelector('button.saved') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(50)
    expect(location.hash).toBe('#/history?savings')
    await until(() => !!document.querySelector('.savings h2'))
    expect(document.querySelector('.savings h2')?.textContent).toBe('Savings')
    expect([...document.querySelectorAll('.periods button')].map((b) => b.textContent)).toEqual(['Day', 'Week', 'Month'])
    expect((document.querySelector('section.history') as HTMLElement).hidden).toBe(true)

    // Week: the box's own totals, named by their days.
    ;([...document.querySelectorAll('.periods button')][1] as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(20)
    expect(document.querySelector('.savings .word')?.textContent).toMatch(/^Saved \d+–\d+ Jul$/)
    expect(document.querySelector('.savings .readout')?.textContent).toMatch(/with no solar or battery/)
  })

  it('opens the node’s own page from a row, and the car’s sheet from its row', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { site } = connected()
    render(History, { props: { site } })
    await until(() => !!lineOf('Battery'))

    ;(lineOf('Battery')!.closest('button') as HTMLButtonElement).click()
    await vi.advanceTimersByTimeAsync(20)
    expect(location.hash).toBe('#/node/battery')
    ;(lineOf('Usage')!.closest('button') as HTMLButtonElement).click()
    expect(location.hash).toBe('#/node/home')

    // The car keeps its own way in.
    ;(lineOf('Car')!.closest('button') as HTMLButtonElement).click()
    expect(location.hash).toBe('#/node/home')
  })

  it('asks nothing while the panel is hidden', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const site = new SiteStore('test')
    const asked = vi.spyOn(site, 'history')
    const prices = vi.spyOn(site, 'prices')
    site.connect(new LoopbackCarrier(new SimBox({ now: () => Date.now() }), { latencyMs: 0 }))
    const { rerender } = render(History, { props: { site, active: false } })

    await vi.advanceTimersByTimeAsync(1_000)
    expect(site.session.phase).toBe('streaming')
    expect(asked).not.toHaveBeenCalled()
    expect(prices).not.toHaveBeenCalled()

    await rerender({ site, active: true })
    await until(() => asked.mock.calls.length > 0)
    expect(asked).toHaveBeenCalledTimes(1)
  })
})

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/svelte'
import { tick } from 'svelte'
import PlanStrip from './PlanStrip.svelte'
import { liveMoment, keptMoment, waitingMoment } from '$lib/format/plan-glance'
import { at, night } from '$lib/format/plan-night.fixture'
import type { PlanEntry } from '$lib/format/plan-entry'

/* The strip on the iPhone's Monday night at 20:05: what it opens on, what a
 * tap and a drag read, and what it says with no pass to show. */

let width: PropertyDescriptor | undefined
beforeEach(() => {
  width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 412 })
})
afterEach(() => {
  cleanup()
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
  location.hash = ''
})

function mount(entry: PlanEntry = night(), moment = liveMoment(entry, at(12, 20, 5)), extra: Record<string, unknown> = {}) {
  return render(PlanStrip, {
    props: {
      entry, moment, hasCar: true, sentence: moment.nextText, shorter: moment.nextShorter,
      priceNow: '160', unit: 'ÖRE', priceLabel: 'TOTAL INCL. VAT', href: '#/plan', ...extra,
    },
  })
}

const q = (s: string) => document.querySelector(s)
const values = () => [...document.querySelectorAll('.figure .value')].map((v) => v.textContent)

describe('the strip', () => {
  it('opens on the battery’s run under way, from the battery’s level now', async () => {
    const entry = night()
    entry.battery!.forEach((s, i) => { s.levelPct = 60 - i })
    mount(entry, liveMoment(entry, at(12, 20, 5)), { levelNow: 58 })
    await tick()
    expect(q('.head')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('NEXT 12 H · TOTAL INCL. VAT 160 ÖRE NOW ›')
    expect(values()).toEqual(['Discharges', `58 → 56 %`, '160 öre'])
    expect([...document.querySelectorAll('.figure .sub')].map((s) => s.textContent)).toEqual(['until 21:15', '2.1 kWh in all', 'during the pass'])
  })

  it('shows the figures of the pass a tap chooses', async () => {
    mount()
    await tick()
    const car = [...document.querySelectorAll<HTMLButtonElement>('button.pass')].find((b) => b.getAttribute('aria-label')!.startsWith('Car charges'))!
    car.click()
    await tick()
    expect(values()).toEqual(['Charges', `80 %`, '49 öre'])
    expect(car.getAttribute('aria-pressed')).toBe('true')
  })

  it('reads one quarter at a time under a drag, and a drag opens nothing', async () => {
    mount()
    await tick()
    const plot = q('.plot') as HTMLElement
    const at = (type: string, x: number) =>
      plot.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: 60 }))
    // The quarters run across 412 less the scale's gutter: 384 px for 48.
    at('pointerdown', 100)
    at('pointermove', 102)
    await tick()
    expect(q('.doing'), 'two pixels is a tap, not a read').toBeNull()
    at('pointermove', 2 * 8 * 24 + 4)
    await tick()
    // 384 / 48 = 8 px a quarter; 388 px is the last, 07:45.
    expect(q('.head')!.textContent!.replace(/\s+/g, ' ')).toContain('07:45 · 160 ÖRE')
    expect(q('.doing')!.textContent).toBe('DISCHARGES')
    at('pointerup', 388)
    ;(q('.open') as HTMLAnchorElement).click()
    await tick()
    expect(location.hash).toBe('')
    expect(q('.doing')).toBeNull()
    expect(q('.kicker')!.textContent).toBe('NEXT 12 H · TOTAL INCL. VAT')
  })

  it('says the sentence when the box does something other than the plan', async () => {
    mount(night(), liveMoment(night(), at(12, 20, 5)), {
      sentence: 'Discharging 1.2 kW. The plan said: charge 2.6 kW.', sentenceFirst: true,
    })
    await tick()
    expect(q('.figures')).toBeNull()
    expect(q('.sentence')!.textContent).toBe('Discharging 1.2 kW. The plan said: charge 2.6 kW.')
  })

  it('draws the line’s shape before the box answers, and greys an old plan', async () => {
    const waiting = waitingMoment(night(), at(12, 20, 5))
    const view = mount(night(), waiting)
    await tick()
    expect(q('.sentence.placeholder')).not.toBeNull()
    view.unmount()

    mount(night(), keptMoment(night(), at(12, 18), at(12, 20, 5), true))
    await tick()
    expect(q('.strip.grey')).not.toBeNull()
    expect(q('.kicker')!.textContent).toBe('OLD PLAN · 18:00 · TOTAL INCL. VAT')
  })

  // On the plan's own page: the price opens the price page, a tap off the
  // passes opens nothing, and the lanes carry the battery's level.
  it('opens the price page from the plan, with the level in a row of its own', async () => {
    const entry = night()
    entry.battery!.forEach((s, i) => { s.levelPct = 60 - i })
    mount(entry, liveMoment(entry, at(12, 20, 5)), { href: null, priceHref: '#/price', levelHeight: 50 })
    await tick()
    expect(q('.plot a.open'), 'a tap off the passes opened something').toBeNull()
    expect(q('.head a.price')!.getAttribute('href')).toBe('#/price')
    expect(q('.head a.price')!.getAttribute('aria-label')).toMatch(/Opens the prices\./)
    const labels = [...document.querySelectorAll('svg text')].map((t) => t.textContent)
    expect(labels).toEqual(expect.arrayContaining(['0\u00A0%', '100\u00A0%']))
    expect(document.querySelectorAll('svg path[stroke-width="1.75"]').length).toBeGreaterThan(0)
  })
})

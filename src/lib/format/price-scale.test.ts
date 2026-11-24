import { describe, expect, it } from 'vitest'
import { PriceScale } from './price-scale'

/* The iPhone's PriceScaleTests: a round top just over the dearest, so a
 * bar's height is its price. Erik's morning, 438 to 556 öre, started it. */
describe('PriceScale', () => {
  it('tops out at the first round figure over the dearest', () => {
    expect(PriceScale.round(556)).toBe(600)
    expect(PriceScale.round(182)).toBe(200)
    expect(PriceScale.round(142)).toBe(150)
    expect(PriceScale.round(50)).toBe(50)
    expect(PriceScale.round(1_250)).toBe(1_500)
    expect(PriceScale.round(2.3)).toBe(2.5)
  })

  it('reads Erik’s morning as a fifth dearer, not five times', () => {
    const s = new PriceScale([462, 438, 556, 528], 'SEK')
    expect(s.top).toBe(600)
    expect(s.bottom).toBe(0)
    expect(s.lines).toEqual([300, 600])
    expect(s.fraction(438)).toBeCloseTo(0.73, 3)
    expect(s.fraction(556)).toBeCloseTo(0.9267, 3)
    expect(s.zero).toBe(0)
    expect(s.label(300)).toBe('300')
  })

  it('hangs a price below zero under the line', () => {
    const s = new PriceScale([-12, 40, 96], 'SEK')
    expect(s.top).toBe(100)
    expect(s.bottom).toBe(-15)
    expect(s.zero).toBeCloseTo(15 / 115, 9)
    expect(s.fraction(-12)).toBeLessThan(s.zero)
  })

  it('keeps its shape with nothing priced', () => {
    const empty = new PriceScale([], 'SEK')
    expect(empty.top).toBe(1)
    expect(empty.bottom).toBe(0)
    expect(new PriceScale([0, 0], 'SEK').fraction(0)).toBe(0)
  })

  it('rounds in the unit drawn', () => {
    const s = new PriceScale([230], 'CZK')
    expect(s.top).toBe(250)
    expect(s.label(250)).toBe('2.5')
  })

  it('gives three to five round prices for an axis', () => {
    expect(new PriceScale([90], 'SEK').ticks).toEqual([25, 50, 75, 100])
    expect(new PriceScale([140], 'SEK').ticks).toEqual([50, 100, 150])
    expect(new PriceScale([181], 'SEK').ticks).toEqual([50, 100, 150, 200])
  })
})

import { describe, it, expect } from 'vitest'
import { barSpark, emptySpark, lineSpark, priceSpark } from './spark'

describe('a day, small', () => {
  it('draws a one-way node from the bottom and a two-way node from the middle', () => {
    expect(lineSpark([{ at: 0, w: 100 }], false).base).toBe(29)
    expect(lineSpark([{ at: 0, w: 100 }], true).base).toBe(15)
    expect(emptySpark(true).base).toBe(15)
    expect(emptySpark(false).line).toBe('')
  })

  it('breaks the line at a hole and closes each run to the base', () => {
    const s = lineSpark([{ at: 0, w: 200 }, { at: 0.1, w: 200 }, null, { at: 0.5, w: 100 }], false)
    // Two runs: two moves in the line, two closed bodies.
    expect(s.line.match(/M/g)).toHaveLength(2)
    expect(s.body.match(/Z/g)).toHaveLength(2)
    // The highest reading reaches the top of its reach, under a 200 W floor.
    expect(s.line.startsWith('M0 1')).toBe(true)
  })

  it('gives below zero to the lower half of a two-way strip', () => {
    const s = lineSpark([{ at: 0, w: -400 }], true)
    expect(s.line).toBe('M0 29')
  })

  it('draws the car’s hours as bars, never thinner than a hairline', () => {
    const s = barSpark([
      { at: 0.25, width: 1 / 24, wh: 7_000 },
      { at: 0.3, width: 1 / 24, wh: 1 },
      { at: 0.4, width: 1 / 24, wh: 0 },
    ])
    expect(s.bars).toHaveLength(2)
    expect(s.bars[0]!.top).toBe(1)
    expect(s.bars[1]!.height).toBe(1.5)
  })

  it('hangs a price below zero from where nothing costs anything', () => {
    const s = priceSpark([
      { at: 0, width: 0.5, minor: 90, third: 'dear' },
      { at: 0.5, width: 0.5, minor: -10, third: 'cheap' },
    ])
    expect(s.base).toBeCloseTo(1 + (28 * 90) / 100, 9)
    expect(s.bars[0]!.top + s.bars[0]!.height).toBeCloseTo(s.base, 9)
    expect(s.bars[1]!.top).toBe(s.base)
    expect(s.bars.map((b) => b.ink)).toEqual([0.8, 0.32])
  })
})

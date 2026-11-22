/* The timeline's geometry, ported from the iPhone's TimelineTests and the
 * YDomain rules (ftw-app, FTWSharedTests). */

import { describe, expect, it } from 'vitest'
import { ZoneClock } from '$lib/format/zone-clock'
import { binned, monotone, nice, rungsOf, stableDomain, timelinePicture, type TimelineSeries } from './timeline-picture'

const clock = new ZoneClock('UTC')

function series(over: Partial<TimelineSeries> = {}): TimelineSeries {
  return { key: 'home', color: 'var(--fg)', twoWay: false, stepMs: 300_000, history: [], observations: [], gapMs: 3_500, ahead: null, live: true, ...over }
}

const base = { fromMs: 0, toMs: 600_000, nowMs: 600_000, width: 350, height: 200, floorW: 1, previous: null, clock }

describe('the scale', () => {
  it('ends each side on a nice step past its peak', () => {
    expect(nice(300)).toBe(300)
    expect(nice(3_300)).toBe(5_000)
    expect(nice(0)).toBe(0)
    expect(stableDomain(-450, 2_000, null, 1)).toEqual({ lower: -500, upper: 3_000 })
    // The floor is the least a side with data reaches, and the top without.
    expect(stableDomain(0, 100, null, 2_000)).toEqual({ lower: -0, upper: 2_000 })
    expect(stableDomain(0, 0, null, 3_000)).toEqual({ lower: -0, upper: 3_000 })
  })

  it('grows at once and shrinks only when the data fills under 55 %', () => {
    const before = { lower: 0, upper: 5_000 }
    expect(stableDomain(0, 6_000, before, 1).upper).toBe(7_500)
    expect(stableDomain(0, 3_000, before, 1).upper).toBe(5_000)
    expect(stableDomain(0, 2_000, before, 1).upper).toBe(3_000)
  })

  it('marks at most two round values between the ends, never zero', () => {
    expect(rungsOf({ lower: -2_000, upper: 7_500 })).toEqual([2_500, 5_000])
    expect(rungsOf({ lower: -3_000, upper: 5_000 })).toEqual([2_500])
    expect(rungsOf({ lower: 0, upper: 5 })).toEqual([])
  })
})

describe('the lines', () => {
  /* Lines use a monotone cubic, so they invent no peaks. */
  it('never overshoots the readings it joins', () => {
    const d = monotone([[0, 50], [10, 10], [20, 10], [30, 90]])
    const ys = [...d.matchAll(/C[\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+)/g)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])])
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10)
    expect(Math.max(...ys)).toBeLessThanOrEqual(90)
  })

  /* Fifteen minutes at five readings a second on a whole day: the bins keep
   * the trace's first reading and its head, and leave a short window's
   * readings as they were. */
  it('bins a long window’s live trace and keeps its ends', () => {
    const run = Array.from({ length: 4_500 }, (_, i) => ({ t: i * 200, v: 2_000 + 1_500 * Math.sin(i / 400) }))
    const bins = binned(run, 165_000)
    expect(bins.length).toBeLessThan(20)
    expect(bins[0]).toEqual(run[0])
    expect(bins[bins.length - 1]).toEqual(run[run.length - 1])
    const short = run.slice(0, 300)
    expect(binned(short, 0)).toEqual(short)
  })
})

describe('the picture', () => {
  it('fits a live peak without changing the stored means', () => {
    const history = [{ startMs: 0, value: 1_000 }, { startMs: 300_000, value: 2_000 }]
    const a = timelinePicture({ ...base, series: [series({ history })] })
    const b = timelinePicture({ ...base, series: [series({ history, observations: [{ t: 590_000, v: 8_000 }] })] })
    expect(a.domain.upper).toBe(3_000)
    expect(b.domain.upper).toBeGreaterThanOrEqual(8_000)
    expect(history).toEqual([{ startMs: 0, value: 1_000 }, { startMs: 300_000, value: 2_000 }])
  })

  it('hides no history under a lone reading, and leaves a source silence uncovered', () => {
    const lone = timelinePicture({ ...base, series: [series({ observations: [{ t: 100_000, v: 2_000 }] })] })
    expect(lone.layers[0]!.uncovered).toHaveLength(1)
    const runs = timelinePicture({
      ...base,
      series: [series({ observations: [{ t: 100_000, v: 2_000 }, { t: 101_000, v: 2_100 }, { t: 200_000, v: 1_000 }, { t: 201_000, v: 900 }] })],
    })
    const x = (ms: number) => Math.round((ms / 600_000) * 350 * 10) / 10
    const shown = runs.layers[0]!.uncovered.map((u) => [Math.round(u.x0 * 10) / 10, Math.round(u.x1 * 10) / 10])
    expect(shown.slice(1, 2)).toEqual([[x(101_000), x(200_000)]])
    // The silence breaks the line: two runs, two strokes.
    expect(runs.layers[0]!.trace.match(/M/g)).toHaveLength(2)
  })

  it('glows only at a fresh live head', () => {
    const observations = [{ t: 595_000, v: 500 }, { t: 596_000, v: 520 }, { t: 597_000, v: 510 }]
    expect(timelinePicture({ ...base, nowMs: 598_000, series: [series({ observations })] }).layers[0]!.head).not.toBeNull()
    expect(timelinePicture({ ...base, nowMs: 598_000, series: [series({ observations, live: false })] }).layers[0]!.head).toBeNull()
    expect(timelinePicture({ ...base, nowMs: 610_000, toMs: 700_000, series: [series({ observations })] }).layers[0]!.head).toBeNull()
  })

  it('hatches a hole on its way and dots a hole the box has no record for', () => {
    const history = [
      { startMs: 0, value: null },
      { startMs: 300_000, value: null, fetching: true },
      { startMs: 600_000, value: 500 },
    ]
    const p = timelinePicture({ ...base, toMs: 900_000, nowMs: 900_000, width: 700, series: [series({ history })] })
    const layer = p.layers[0]!
    expect(layer.missing).toMatch(/^M0 [\d.]+H[\d.]+$/)
    expect(layer.fetching).toHaveLength(1)
    expect(layer.fetching[0]!.label).toBe(true)
  })

  /* An hourly forecast is one stepped line: each hour at its own mean,
   * joined where the hours meet, and broken where the forecast is. */
  it('draws an hourly forecast as one stepped line', () => {
    const marks = [
      { startMs: 0, endMs: 3_600_000, watts: 2_000 },
      { startMs: 3_600_000, endMs: 7_200_000, watts: 1_000 },
      { startMs: 10_800_000, endMs: 14_400_000, watts: 3_000 },
    ]
    const p = timelinePicture({ ...base, fromMs: 0, toMs: 14_400_000, nowMs: 0, width: 400, height: 100, series: [series({ ahead: { kind: 'forecast', marks } })] })
    expect(p.domain.upper).toBe(5_000)
    expect(p.layers[0]!.forecast).toBe('M0 60H100V80H200M300 40H400')
  })

  it('keeps a short future window’s hourly forecast and clips it at now', () => {
    const marks = [{ startMs: 0, endMs: 3_600_000, watts: 2_000 }]
    const ahead = { kind: 'forecast' as const, marks }
    const p = timelinePicture({ ...base, fromMs: 1_800_000, toMs: 2_400_000, nowMs: 2_100_000, width: 300, height: 100, series: [series({ ahead })] })
    expect(p.layers[0]!.forecast).toBe('M150 33.3H300')
    const before = timelinePicture({ ...base, fromMs: 1_800_000, toMs: 2_000_000, nowMs: 2_100_000, width: 300, height: 100, series: [series({ ahead })] })
    expect(before.layers[0]!.forecast).toBe('')
  })

  it('scales a future window on its visible plan only, and draws the plan as ghost bars', () => {
    const marks = [{ startMs: 0, endMs: 3_600_000, watts: 20_000 }, { startMs: 3_600_000, endMs: 7_200_000, watts: -1_000 }]
    const p = timelinePicture({ ...base, fromMs: 3_600_000, toMs: 7_200_000, nowMs: 0, width: 300, height: 100, series: [series({ twoWay: true, ahead: { kind: 'plan', marks } })] })
    expect(p.domain.upper).toBeLessThan(20_000)
    expect(p.domain.lower).toBeLessThanOrEqual(-1_000)
    expect(p.layers[0]!.bars).toHaveLength(1)
    expect(p.layers[0]!.bars[0]!.y).toBe(p.zeroY)
  })

  it('says which way is up on a two-way chart, in words and never a minus', () => {
    const history = [{ startMs: 0, value: 1_500 }, { startMs: 300_000, value: -800 }]
    const p = timelinePicture({ ...base, series: [series({ twoWay: true, history, directions: { up: 'charging', down: 'discharging' } })] })
    expect(p.directions).toEqual({ up: '↑ CHARGING', down: '↓ DISCHARGING' })
    expect(p.rungs.map((r) => r.label).join(' ')).not.toMatch(/-/)
  })

  it('marks the hours of a day and keeps them clear of now', () => {
    const day = { fromMs: 0, toMs: 86_400_000 }
    const p = timelinePicture({ ...base, ...day, nowMs: 86_400_000, series: [series()] })
    expect(p.ticks.map((t) => t.label)).toEqual(['06:00', '12:00', '18:00'])
    const mid = timelinePicture({ ...base, ...day, nowMs: 12 * 3_600_000 + 60_000, series: [series()] })
    expect(mid.nowX).not.toBeNull()
    expect(mid.ticks.map((t) => t.label)).toEqual(['06:00', '18:00'])
  })
})

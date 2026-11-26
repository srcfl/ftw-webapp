/* The car on the one timeline, from the iPhone's CarPlan and NodeHistory:
 * the opening window, the ledger's hours as means, and the plan's charging
 * after now. */

import { describe, expect, it } from 'vitest'
import { CAR_STEP_MS, atCarOpening, carAhead, carOpening, carSamples } from './car-timeline'
import { following, transformed } from './timeline-window'
import { readingAt } from './timeline'
import { ZoneClock } from './zone-clock'

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 10, 22, 21, 30, 0)

describe('the car timeline', () => {
  it('opens on the six hours behind and the eighteen ahead, and follows now', () => {
    const w = carOpening(NOW)
    expect(w.fromMs).toBe(NOW - 6 * HOUR)
    expect(w.toMs).toBe(NOW + 18 * HOUR)
    expect(atCarOpening(w)).toBe(true)
    const later = following(w, NOW + 10 * 60_000, new ZoneClock('UTC'))
    expect(later.fromMs).toBe(NOW + 10 * 60_000 - 6 * HOUR)
    expect(atCarOpening(later)).toBe(true)
    // Dragged or pinched, it is no longer the opening, so the way back shows.
    expect(atCarOpening(transformed(w, 0.5, 0.3, 1, NOW))).toBe(false)
    expect(atCarOpening(transformed(w, 0.25, 0.25, 2, NOW))).toBe(false)
  })

  it("draws the ledger's hours as hourly means, and stays hourly", () => {
    const hours = [
      { startMs: NOW - 30 * HOUR, lenMs: HOUR, wh: 900 },
      { startMs: NOW - 3.5 * HOUR, lenMs: HOUR, wh: 7_200 },
      { startMs: NOW - 2.5 * HOUR, lenMs: HOUR, wh: 3_600 },
    ]
    const samples = carSamples(hours, NOW - 6 * HOUR)
    expect(samples).toEqual([
      { startMs: NOW - 3.5 * HOUR, value: 7_200 },
      { startMs: NOW - 2.5 * HOUR, value: 3_600 },
    ])
    // A moment inside an hour reads that hour's mean, whole.
    const r = readingAt(NOW - 3 * HOUR, { history: samples, sampleMs: CAR_STEP_MS, observations: [], gapMs: 3_500, nowMs: NOW })
    expect(r).toEqual({ kind: 'mean', startMs: NOW - 3.5 * HOUR, endMs: NOW - 2.5 * HOUR, watts: 7_200 })
  })

  it("carries the plan's charging after now as ghost bars", () => {
    const ahead = carAhead([
      { fromMs: NOW - 2 * HOUR, toMs: NOW - HOUR, peakW: 7_000 },
      { fromMs: NOW + 4 * HOUR, toMs: NOW + 6 * HOUR, peakW: null, energyWh: 14_000 },
      { fromMs: NOW + HOUR, toMs: NOW + 2 * HOUR, peakW: 11_000 },
    ], NOW)
    expect(ahead).toEqual({
      kind: 'plan',
      marks: [
        { startMs: NOW + HOUR, endMs: NOW + 2 * HOUR, watts: 11_000 },
        { startMs: NOW + 4 * HOUR, endMs: NOW + 6 * HOUR, watts: 7_000 },
      ],
    })
    expect(readingAt(NOW + 5 * HOUR, { history: [], observations: [], gapMs: 3_500, nowMs: NOW, ahead })).toMatchObject({ kind: 'plan', watts: 7_000 })
    expect(carAhead([], NOW)).toBeNull()
  })
})

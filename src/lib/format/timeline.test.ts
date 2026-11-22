/* The node timeline's rules, ported case by case from the iPhone's
 * TimelineTests (ftw-app, FTWSharedTests) and the chip cases of
 * NodeLiveTests. */

import { describe, expect, it } from 'vitest'
import { ZoneClock } from './zone-clock'
import {
  AHEAD_MS,
  HISTORY_MS,
  MAX_SPAN_MS,
  MIN_SPAN_MS,
  aroundNow,
  emptyWords,
  follow,
  followsNow,
  orderedSeries,
  readSeries,
  readingAt,
  readingKind,
  readingWhen,
  readingWords,
  recordedEnergy,
  spanOf,
  timeAt,
  timelineSummary,
  today,
  toggledSeries,
  transformed,
  windowLabel,
  type TimelineWindow,
} from './timeline'

const NOW = 1_800_000_000_000
const stockholm = new ZoneClock('Europe/Stockholm')
const utc = new ZoneClock('UTC')

/** A wall time in Stockholm, October 2026 unless said. */
function local(day: number, hour: number, minute = 0, month = 10): number {
  // Stockholm is UTC+2 in summer time and UTC+1 after 25 October 03:00.
  for (const offset of [1, 2]) {
    const ms = Date.UTC(2026, month - 1, day, hour - offset, minute)
    const w = stockholm.wall(ms)
    if (w.hour === hour && w.minute === minute && new Date(ms + stockholm.offsetMs(ms)).getUTCDate() === day) return ms
  }
  throw new Error(`no such wall time ${day} ${hour}:${minute}`)
}

describe('the window', () => {
  it('keeps the time under a moving finger through a pan', () => {
    const original = aroundNow(NOW)
    const next = transformed(original, 0.25, 0.75, 1, NOW)
    expect(timeAt(next, 0.75)).toBe(timeAt(original, 0.25))
    expect(followsNow(next)).toBe(false)
  })

  it('keeps its centroid time while a pinch moves', () => {
    const original = aroundNow(NOW)
    const next = transformed(original, 0.3, 0.6, 2, NOW)
    expect(spanOf(next)).toBe(spanOf(original) / 2)
    expect(timeAt(next, 0.6)).toBeCloseTo(timeAt(original, 0.3), 6)
  })

  it('is not moved by readings or late history once panned, and Today goes back', () => {
    const held = transformed(aroundNow(NOW), 0, 0.5, 1, NOW)
    expect(follow(held, NOW + 120_000, stockholm)).toEqual(held)
    const back = today(NOW + 120_000, stockholm)
    expect(back.isToday).toBe(true)
  })

  /* A node opens on today, midnight to midnight on the household's clock,
   * holds through the day and rolls at midnight, into a 25-hour day when
   * the clock turns back. */
  it('opens on today and rolls at midnight', () => {
    let w = today(local(24, 15, 13), stockholm)
    expect(w.fromMs).toBe(local(24, 0))
    expect(w.toMs).toBe(local(25, 0))
    expect(w.isToday && followsNow(w)).toBe(true)
    const held = w
    w = follow(w, local(24, 23, 59), stockholm)
    expect(w).toBe(held)
    w = follow(w, local(25, 0, 1), stockholm)
    expect(w.fromMs).toBe(local(25, 0))
    expect(w.toMs).toBe(local(26, 0))
    expect(spanOf(w)).toBe(25 * 3_600_000)
    expect(w.isToday).toBe(true)
  })

  /* In the first hour of the 25-hour day, a gesture that moves nothing
   * leaves today as it is: its end is in reach. */
  it('has the long day in reach from its first hour', () => {
    const now = local(25, 0, 30)
    const t = today(now, stockholm)
    expect(spanOf(t)).toBe(25 * 3_600_000)
    const still = transformed(t, 0.5, 0.5, 1, now)
    expect(still).toEqual(t)
    expect(still.isToday).toBe(true)
  })

  /* Pinched in on now, the window follows now, so it is live; dragged to
   * yesterday it holds still. A gesture that moves nothing keeps today. */
  it('follows now while now is in it and holds yesterday still', () => {
    const now = local(24, 15)
    const t = today(now, stockholm)
    const f = (now - t.fromMs) / spanOf(t)
    let live = transformed(t, f, f, 24, now)
    expect(live.isToday).toBe(false)
    expect(Math.abs(spanOf(live) - 3_600_000)).toBeLessThan(1)
    expect(live.nowFraction).not.toBeNull()
    const from = live.fromMs
    live = follow(live, now + 60_000, stockholm)
    expect(Math.abs(live.fromMs - (from + 60_000))).toBeLessThan(1)
    const yesterday = transformed(t, 0, 1, 1, now)
    expect(yesterday.fromMs).toBe(local(23, 0))
    expect(followsNow(yesterday)).toBe(false)
    expect(follow(yesterday, now + 60_000, stockholm)).toBe(yesterday)
    expect(transformed(t, 0.3, 0.3, 1, now).isToday).toBe(true)
  })

  it('bounds the past it reaches and the zoom', () => {
    const initial = aroundNow(NOW)
    const oldest = transformed(initial, 0, 1_000, 0.0001, NOW)
    expect(oldest.fromMs).toBe(NOW - HISTORY_MS)
    expect(spanOf(oldest)).toBe(MAX_SPAN_MS)
    const closest = transformed(initial, 0.5, 0.5, 1_000, NOW)
    expect(spanOf(closest)).toBe(MIN_SPAN_MS)
    const future = transformed(initial, 0, -1_000, 1, NOW)
    expect(future.toMs).toBe(NOW + AHEAD_MS)
    expect(followsNow(future)).toBe(false)
    expect(transformed(initial, Number.NaN, 0, 1, NOW)).toBe(initial)
  })

  it('keeps elapsed time and the finger across both clock changes', () => {
    for (const now of [local(29, 4, 0, 3), local(25, 4)]) {
      const w = aroundNow(now, 6 * 3_600_000)
      const zoomed = transformed(w, 0.4, 0.6, 2, now)
      expect(timeAt(zoomed, 0.6)).toBeCloseTo(timeAt(w, 0.4), 6)
      expect(spanOf(zoomed)).toBe(3 * 3_600_000)
    }
  })
})

describe('what the window shows, in words', () => {
  const now = local(24, 15)
  const t = today(now, stockholm)

  it('names a whole day as a person does', () => {
    expect(windowLabel(t, now, stockholm)).toBe('Today')
    expect(windowLabel(transformed(t, 0, 1, 1, now), now, stockholm)).toBe('Yesterday')
    const tomorrow: TimelineWindow = { fromMs: local(25, 0), toMs: local(26, 0), isToday: false, nowFraction: null }
    expect(windowLabel(tomorrow, now, stockholm)).toBe('Tomorrow')
  })

  it('names a stretch by its days and times', () => {
    const night: TimelineWindow = { fromMs: local(23, 18), toMs: local(24, 6), isToday: false, nowFraction: null }
    expect(windowLabel(night, now, stockholm)).toBe('Yesterday 18:00 – Today 06:00')
    const hour: TimelineWindow = { fromMs: local(24, 14, 22), toMs: local(24, 15, 22), isToday: false, nowFraction: 0.6 }
    expect(windowLabel(hour, now, stockholm)).toBe('Today 14:22–15:22')
    const older: TimelineWindow = { fromMs: local(22, 12), toMs: local(23, 0), isToday: false, nowFraction: null }
    expect(windowLabel(older, now, stockholm)).toBe('Thu 22 Oct 12:00–24:00')
  })
})

describe('what a moment reads', () => {
  it('lets a source observation win without rewriting the stored mean', () => {
    const history = [{ startMs: 0, value: 1_000 }]
    const observation = { t: 210_000, v: 4_000 }
    expect(readingAt(210_100, { history, observations: [observation], gapMs: 3_500, nowMs: 240_000 }))
      .toEqual({ kind: 'observation', atMs: 210_000, watts: 4_000, seen: true })
    expect(history).toEqual([{ startMs: 0, value: 1_000 }])
    expect(readingAt(30_000, { history, observations: [observation], gapMs: 3_500, nowMs: 300_000 }))
      .toEqual({ kind: 'mean', startMs: 0, endMs: 300_000, watts: 1_000 })
  })

  it('reads a confirmed hole as neither zero nor an interpolated reading', () => {
    const history = [{ startMs: 0, value: null }, { startMs: 300_000, value: 0 }]
    const observations = [{ t: 20_000, v: 1_000 }, { t: 40_000, v: 3_000 }]
    expect(readingAt(30_000, { history, observations, gapMs: 3_500, nowMs: 600_000 })).toEqual({ kind: 'missing' })
    expect(readingAt(310_000, { history, observations: [], gapMs: 3_500, nowMs: 600_000 }))
      .toEqual({ kind: 'mean', startMs: 300_000, endMs: 600_000, watts: 0 })
    expect(readingAt(30_000, { history: [{ startMs: 0, value: null, fetching: true }], observations: [], gapMs: 3_500, nowMs: 600_000 }))
      .toEqual({ kind: 'fetching' })
  })

  it('keeps restored points saved and never reads a future point as live', () => {
    const observations = [{ t: 20_000, v: 1_000, seen: false }, { t: 40_000, v: 3_000 }]
    expect(readingAt(20_000, { history: [], observations, gapMs: 3_500, nowMs: 30_000 }))
      .toEqual({ kind: 'observation', atMs: 20_000, watts: 1_000, seen: false })
    expect(readingAt(40_000, { history: [], observations, gapMs: 3_500, nowMs: 30_000 })).toEqual({ kind: 'missing' })
  })

  it('makes the future explicit and lets it never replace the measured past', () => {
    const marks = [{ startMs: 0, endMs: 3_600_000, watts: 5_000 }]
    const history = [{ startMs: 0, value: 1_000 }]
    const base = { history, observations: [], gapMs: 3_500, nowMs: 300_000 }
    expect(readingAt(150_000, { ...base, ahead: { kind: 'forecast', marks } }))
      .toEqual({ kind: 'mean', startMs: 0, endMs: 300_000, watts: 1_000 })
    expect(readingAt(400_000, { ...base, ahead: { kind: 'forecast', marks } }))
      .toEqual({ kind: 'forecast', startMs: 300_000, endMs: 3_600_000, watts: 5_000 })
    expect(readingAt(400_000, { ...base, ahead: { kind: 'plan', marks } }))
      .toEqual({ kind: 'plan', startMs: 300_000, endMs: 3_600_000, watts: 5_000 })
  })

  /* Energy recorded in the first second, over the whole five-minute bucket,
   * can round near zero while power is 3 kW. */
  it('does not let an open bucket say the live load fell to zero', () => {
    const partial = [{ startMs: 300_000, value: 10 }]
    expect(readingAt(300_500, { history: partial, observations: [], gapMs: 3_500, nowMs: 301_000 })).toEqual({ kind: 'fetching' })
    expect(readingAt(300_500, { history: partial, observations: [{ t: 300_500, v: 3_000 }], gapMs: 3_500, nowMs: 301_000 }))
      .toEqual({ kind: 'observation', atMs: 300_500, watts: 3_000, seen: true })
    const e = recordedEnergy(partial, { fromMs: 300_000, toMs: 600_000, nowMs: 301_000 })
    expect([e.knownMs, e.inWh, e.fetchingMs, e.missingMs]).toEqual([0, 0, 1_000, 0])
    expect(readingAt(300_500, { history: partial, observations: [], gapMs: 3_500, nowMs: 600_000 }))
      .toEqual({ kind: 'mean', startMs: 300_000, endMs: 600_000, watts: 10 })
  })

  it('reads in words, never with a minus', () => {
    const clock = utc
    const at = Date.UTC(2026, 9, 24, 21, 30)
    expect(readingWords({ kind: 'plan', startMs: at, endMs: at + 900_000, watts: -2_100 }, at, clock)).toBe('21:30–21:45 · plan 2.1 kW')
    expect(readingWords({ kind: 'observation', atMs: at + 12_000, watts: 437, seen: false }, at, clock)).toBe('21:30:12 · saved 437 W')
    expect(readingWords({ kind: 'missing' }, at, clock)).toBe('21:30 · no data')
    expect(readingWords({ kind: 'fetching' }, at, clock)).toBe('21:30 · Waiting for history')
    expect(readingWhen({ kind: 'plan', startMs: at, endMs: at + 900_000, watts: 2_000 }, 'battery', at, clock)).toBe('21:30–21:45 · plan · charging')
    expect(readingWhen({ kind: 'mean', startMs: at, endMs: at + 300_000, watts: -900 }, 'grid', at, clock)).toBe('21:30–21:35 · selling')
    expect(readingKind({ kind: 'forecast', startMs: at, endMs: at + 900_000, watts: 1_500 }, 'solar')).toBe(' · forecast · producing')
    // A window's end at midnight reads 24:00.
    expect(readingWords({ kind: 'mean', startMs: Date.UTC(2026, 9, 24, 23, 55), endMs: Date.UTC(2026, 9, 25), watts: 100 }, at, clock))
      .toBe('23:55–24:00 · 100 W')
  })
})

describe('what the past adds up to', () => {
  it('clips the past and never includes the future or live twice', () => {
    const samples = [{ startMs: 0, value: 1_200 }, { startMs: 300_000, value: null }, { startMs: 600_000, value: 9_000 }]
    const e = recordedEnergy(samples, { fromMs: 150_000, toMs: 900_000, nowMs: 600_000 })
    expect(e.inWh).toBe(50)
    expect(e.knownMs).toBe(150_000)
    expect(e.missingMs).toBe(300_000)
    expect(e.prorated).toBe(true)
    const future = recordedEnergy(samples, { fromMs: 600_000, toMs: 900_000, nowMs: 600_000 })
    expect([future.inWh, future.knownMs, future.missingMs]).toEqual([0, 0, 0])
  })

  it('reads all missing as unknown but a recorded zero as known', () => {
    const absent = recordedEnergy([{ startMs: 0, value: null }], { fromMs: 0, toMs: 300_000, nowMs: 300_000 })
    expect([absent.knownMs, absent.missingMs]).toEqual([0, 300_000])
    const pending = recordedEnergy([{ startMs: 0, value: null, fetching: true }], { fromMs: 0, toMs: 300_000, nowMs: 300_000 })
    expect([pending.knownMs, pending.missingMs, pending.fetchingMs]).toEqual([0, 0, 300_000])
    const zero = recordedEnergy([{ startMs: 0, value: 0 }], { fromMs: 0, toMs: 300_000, nowMs: 300_000 })
    expect([zero.inWh, zero.knownMs, zero.missingMs]).toEqual([0, 300_000, 0])
  })

  it('keeps an hourly ledger mean hourly', () => {
    const e = recordedEnergy([{ startMs: 0, value: 3_000 }], { sampleMs: 3_600_000, fromMs: 0, toMs: 3_600_000, nowMs: 3_600_000 })
    expect(e.inWh).toBe(3_000)
    expect(e.prorated).toBe(false)
  })

  it('says it under the chart in the node’s words', () => {
    const w: TimelineWindow = { fromMs: 0, toMs: 3_600_000, isToday: false, nowFraction: null }
    const samples = Array.from({ length: 12 }, (_, i) => ({ startMs: i * 300_000, value: i < 6 ? 2_000 : -1_000 }))
    const base = { node: 'battery' as const, window: w, nowMs: 3_600_000, samples, sampleMs: 300_000, loaded: true, problem: null }
    expect(timelineSummary(base)).toBe('Charged 1.0 kWh · discharged 0.5 kWh')
    // A window with now in it adds up what has passed.
    expect(timelineSummary({ ...base, nowMs: 1_800_000 })).toBe('So far: charged 1.0 kWh · discharged 0.0 kWh')
    // A cut through a stored interval is an estimate.
    expect(timelineSummary({ ...base, window: { ...w, fromMs: 150_000 } })).toMatch(/^≈ Charged /)
    // Holes of ten minutes or more are named.
    const holes = samples.map((s, i) => (i < 3 ? { ...s, value: null } : s))
    expect(timelineSummary({ ...base, samples: holes })).toBe('Charged 0.5 kWh · discharged 0.5 kWh · 15 min not recorded')
    expect(timelineSummary({ ...base, samples: [] })).toBe('No recorded energy in this window.')
    expect(timelineSummary({ ...base, samples: [], loaded: false })).toBe('Fetching history…')
    const ahead = { ...w, fromMs: 4_000_000, toMs: 7_000_000 }
    expect(timelineSummary({ ...base, window: ahead })).toBe('What FTW plans, not measured.')
    expect(timelineSummary({ ...base, node: 'solar', window: ahead })).toBe('What FTW forecasts, not measured.')
    expect(timelineSummary({ ...base, problem: 'Not up to date. Your box is out of reach.' })).toBe('Not up to date. Your box is out of reach.')
    expect(timelineSummary(base)).not.toMatch(/-\d/)
  })

  it('says over an empty chart why it is empty', () => {
    const w: TimelineWindow = { fromMs: 0, toMs: 600_000, isToday: false, nowFraction: null }
    const base = { node: 'grid' as const, window: w, nowMs: 600_000, history: [], sampleMs: 300_000, observations: [], ahead: null, loaded: true, problem: null }
    expect(emptyWords(base)).toBe('No recorded history in this window.')
    expect(emptyWords({ ...base, loaded: false })).toBe('Fetching history…')
    expect(emptyWords({ ...base, history: [{ startMs: 0, value: null, fetching: true }] })).toBe('Waiting for history')
    expect(emptyWords({ ...base, history: [{ startMs: 0, value: 5 }] })).toBeNull()
    expect(emptyWords({ ...base, observations: [{ t: 100, v: 1 }] })).toBeNull()
    const ahead = { ...w, fromMs: 700_000, toMs: 900_000 }
    expect(emptyWords({ ...base, window: ahead })).toBe('No plan for this time.')
    expect(emptyWords({ ...base, node: 'home', window: ahead })).toBe('No forecast for this time.')
    expect(emptyWords({ ...base, window: ahead, ahead: { kind: 'plan', marks: [{ startMs: 600_000, endMs: 1_500_000, watts: 1 }] } })).toBeNull()
  })
})

describe('which series a chart shows', () => {
  it('adds or takes away a series, and the last one stays', () => {
    let series = readSeries(null, 'battery')
    expect(series).toEqual(['battery'])
    series = toggledSeries(series, 'grid', 'battery')
    series = toggledSeries(series, 'solar', 'battery')
    // The node's own series first, the rest in Now's order.
    expect(series).toEqual(['battery', 'solar', 'grid'])
    series = toggledSeries(series, 'battery', 'battery')
    expect(series).toEqual(['solar', 'grid'])
    series = toggledSeries(series, 'solar', 'battery')
    expect(toggledSeries(series, 'grid', 'battery')).toEqual(['grid'])
    expect(readSeries('grid,bogus,home', 'battery')).toEqual(['home', 'grid'])
    expect(readSeries('', 'solar')).toEqual(['solar'])
    expect(orderedSeries(['grid', 'solar'], 'grid')).toEqual(['grid', 'solar'])
  })
})

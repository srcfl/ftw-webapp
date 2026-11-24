/* Today in each node's words. Cases ported from the iPhone's NodeTests
 * (ftw-app, FTWKitTests/NodeTests.swift): EnergyToday, told, DayWords and
 * withoutFillingSteps. */

import { describe, it, expect } from 'vitest'
import { MISSING_SAMPLE, type HistChunk } from '$lib/protocol/messages'
import { FID } from './explanation'
import { etagOf, packColumns, unpackColumns, type SeriesFrame } from '$lib/protocol/history'
import {
  carHours,
  carWhSince,
  dayFoot,
  dayLine,
  dayMissing,
  dayNodes,
  daySamples,
  dayShape,
  kwh,
  sumEnergy,
  told,
  withoutFillingSteps,
  type DaySample,
} from './day'

const STEP = 300_000

const sample = (i: number, watts: number | null, fetching = false): DaySample => ({
  startMs: i * STEP,
  stepMs: STEP,
  watts,
  fetching,
})

describe('a day in each node’s words', () => {
  it('says each node in its own words, both ways where power runs both ways', () => {
    const e = { inWh: 5_000, outWh: 4_200, missingMs: 0 }
    expect(dayLine('solar', e)).toBe('Made 5.0 kWh')
    expect(dayLine('battery', e)).toBe('Charged 5.0 kWh · discharged 4.2 kWh')
    expect(dayLine('grid', e)).toBe('Bought 5.0 kWh · sold 4.2 kWh')
    expect(dayLine('home', e)).toBe('Used 5.0 kWh')
    expect(dayLine('car', { inWh: 33_000, outWh: 0, missingMs: 0 })).toBe('Charged 33 kWh')
    expect(dayShape('solar')).toBe('Made 0.0 kWh')
  })

  it('names a gap only once it is ten minutes', () => {
    expect(dayMissing({ inWh: 0, outWh: 0, missingMs: 0 })).toBeNull()
    expect(dayMissing({ inWh: 0, outWh: 0, missingMs: 540_000 })).toBeNull()
    expect(dayMissing({ inWh: 0, outWh: 0, missingMs: 2_400_000 })).toBe('40 min not recorded')
    expect(dayMissing({ inWh: 0, outWh: 0, missingMs: 3 * 3_600_000 })).toBe('3 h not recorded')
  })

  it('writes energy with one decimal under ten, none from there, and never a sign', () => {
    expect(kwh(140)).toBe('0.1 kWh')
    expect(kwh(9_949)).toBe('9.9 kWh')
    expect(kwh(22_400)).toBe('22 kWh')
    expect(kwh(-500)).toBe('0.0 kWh')
  })
})

describe('energy since midnight', () => {
  it('is the mean power times the step', () => {
    const samples = [sample(0, 1_200), sample(1, -600), sample(2, null), sample(3, 2_400)]
    const all = sumEnergy(samples, 0)
    expect(all.inWh).toBe(100 + 200)
    expect(all.outWh).toBe(50)
    expect(all.missingMs).toBe(STEP)
    // From the middle of the first step: only its second half counts.
    expect(sumEnergy(samples, STEP / 2).inWh).toBe(50 + 200)
  })

  it('is not zero for a day not told', () => {
    const day = (watts: number | null, fetching: boolean) =>
      Array.from({ length: 12 }, (_, i) => sample(i, watts, fetching))
    expect(told(day(null, true), 0, false)).toBeNull()
    expect(told(day(null, false), 0, false)).toBeNull()
    expect(told(day(null, true), 0, true)).toBeNull()
    expect(told([], 0, true)).toBeNull()
    const empty = told(day(null, false), 0, true)
    expect(empty?.inWh).toBe(0)
    expect(empty?.missingMs).toBe(12 * STEP)
    // Something told: its sum, and a step on its way is not missing.
    const some = day(null, true)
    some[0] = sample(0, 1_200)
    const partial = told(some, 0, false)
    expect(partial?.inWh).toBe(100)
    expect(partial?.missingMs).toBe(0)
  })

  it('reads the node’s series from the tiles, solar as what it makes', () => {
    const frame: SeriesFrame = {
      startMs: 0,
      stepMs: STEP,
      points: 4,
      names: ['grid_w', 'pv_w'],
      columns: [Int32Array.from([5, -7, MISSING_SAMPLE, 9]), Int32Array.from([-100, -200, MISSING_SAMPLE, MISSING_SAMPLE])],
    }
    const solar = daySamples(frame, 'solar', STEP, false, 3 * STEP)
    expect(solar.map((s) => s.watts)).toEqual([200, null, null])
    // The step that ended before the box last answered is a hole; the one
    // after it is on its way.
    expect(solar.map((s) => s.fetching)).toEqual([false, false, true])
    expect(daySamples(frame, 'grid', 0, true, 4 * STEP).map((s) => s.fetching)).toEqual([false, false, true, false])
    expect(daySamples(frame, 'car', 0, false, 0)).toEqual([])
    expect(daySamples(null, 'grid', 0, false, 0)).toEqual([])
  })
})

describe('the tile still filling', () => {
  it('loses the steps that had not closed when it came', () => {
    const data = packColumns([Int32Array.from([100, 200, 7]), Int32Array.from([-1, -2, -3])])
    const tile: HistChunk = {
      tileId: 't',
      etag: etagOf(data),
      res: '5m',
      startMs: 0,
      stepMs: STEP,
      series: ['pv_w', 'grid_w'],
      data,
      partial: true,
    }
    const kept = (atMs: number) => {
      const c = withoutFillingSteps(tile, atMs)
      expect(c.etag).toBe(etagOf(c.data))
      return unpackColumns(c.data, 2).map((col) => [...col])
    }
    // Half way through the third step.
    expect(kept(2.5 * STEP)).toEqual([[100, 200, MISSING_SAMPLE], [-1, -2, MISSING_SAMPLE]])
    // On the boundary: the second step has just closed.
    expect(kept(2 * STEP)).toEqual([[100, 200, MISSING_SAMPLE], [-1, -2, MISSING_SAMPLE]])
    // A phone a few seconds behind the box asks before the boundary.
    expect(kept(2 * STEP - 3_000)).toEqual([[100, MISSING_SAMPLE, MISSING_SAMPLE], [-1, MISSING_SAMPLE, MISSING_SAMPLE]])
    // Every step closed: nothing changes, and the box's bytes are untouched.
    expect(withoutFillingSteps(tile, 3 * STEP)).toBe(tile)
    expect(unpackColumns(tile.data, 2).map((col) => [...col])).toEqual([[100, 200, 7], [-1, -2, -3]])
  })
})

describe('the foot under the day', () => {
  it('says where the tiles end, never later than now', () => {
    const at = new Date(2026, 10, 22, 14, 0).getTime()
    const midnight = new Date(2026, 10, 22).getTime()
    const frame: SeriesFrame = {
      startMs: at,
      stepMs: STEP,
      points: 3,
      names: ['grid_w', 'pv_w'],
      columns: [Int32Array.from([5, MISSING_SAMPLE, MISSING_SAMPLE]), Int32Array.from([1, 2, MISSING_SAMPLE])],
    }
    expect(dayFoot(frame, at + 60 * 60_000, midnight)).toBe('AS OF 14:10')
    expect(dayFoot(frame, at + 7 * 60_000, midnight)).toBe('AS OF 14:07')
    expect(dayFoot(frame, at + 60 * 60_000, at + 60 * 60_000)).toBe('AS OF 22 NOV 14:10')
    expect(dayFoot({ ...frame, columns: frame.columns.map((c) => c.map(() => MISSING_SAMPLE)) }, at, midnight)).toBeNull()
    expect(dayFoot(null, at, midnight)).toBeNull()
  })
})

describe('the car’s day, from the box’s energy ledger', () => {
  const HOUR = 3_600_000
  const row = (start: number, wh: number, extra: Record<string, unknown> = {}) => ({
    schema_version: 1,
    asset_id: 'system',
    flow: 'vehicle_charge',
    bucket_start_ms: start,
    bucket_len_ms: HOUR,
    energy_wh: wh,
    source: 'meter',
    quality: 'measured',
    ...extra,
  })

  it('sums the car’s rows per hour, oldest first, and nothing else', () => {
    const hours = carHours([
      row(2 * HOUR, 3_000),
      row(HOUR, 7_200),
      row(HOUR, 300, { asset_id: 'garage' }),
      row(HOUR, 9_999, { flow: 'grid_import' }),
      row(3 * HOUR, 5_000, { quality: 'invalid' }),
      row(4 * HOUR, -50),
      { flow: 'vehicle_charge', bucket_start_ms: 5 * HOUR },
      null,
    ])
    expect(hours).toEqual([
      { startMs: HOUR, lenMs: HOUR, wh: 7_500 },
      { startMs: 2 * HOUR, lenMs: HOUR, wh: 3_000 },
      { startMs: 4 * HOUR, lenMs: HOUR, wh: 0 },
    ])
    expect(carHours(undefined)).toEqual([])
  })

  it('counts since a moment, a bucket cut by it for its share', () => {
    const hours = carHours([row(0, 4_000), row(HOUR, 6_000)])
    expect(carWhSince(hours, 0)).toBe(10_000)
    expect(carWhSince(hours, HOUR / 2)).toBe(8_000)
    expect(carWhSince(hours, 2 * HOUR)).toBe(0)
    // The row's words, as the iPhone says them.
    expect(dayLine('car', { inWh: carWhSince(hours, 0) + 7_000, outWh: 0, missingMs: 0 })).toBe('Charged 17 kWh')
  })
})

describe('which rows a home has', () => {
  it('has a car row only when the box reports a charger', () => {
    const without = new Map([FID.PV_W, FID.BATTERY_W, FID.GRID_W, FID.LOAD_W].map((f) => [f, 0]))
    expect(dayNodes(without)).toEqual(['solar', 'home', 'battery', 'grid'])
    expect(dayNodes(new Map([...without, [FID.EV_W, 0]]))).toEqual(['solar', 'home', 'battery', 'grid', 'car'])
    expect(dayNodes(new Map([[FID.GRID_W, 0], [FID.LOAD_W, 0]]))).toEqual(['home', 'grid'])
  })
})

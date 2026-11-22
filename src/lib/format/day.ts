/* Today, one node at a time: History's rows, from the five-minute tiles.
 *
 * Ported from the iPhone's DayWords, EnergyToday and HistoryModel.samples
 * (ftw-app, FTWKit/State). The words are the iPhone's English; the rules are
 * the same so a household reading both screens sees the same day.
 *
 * A day not told is not zero. A row is known once something since midnight
 * has a value, or once the box has answered and nothing is on its way; until
 * then it holds its shape. A step still on its way never counts as missing.
 */

import { MISSING_SAMPLE, type HistChunk } from '$lib/protocol/messages'
import { etagOf, packColumns, unpackColumns, type SeriesFrame } from '$lib/protocol/history'
import type { RingNode } from '$lib/state/ring'
import { FID } from './explanation'

export type DayNode = RingNode

/** The order a day is told in: what the sun made, what the home used, what
 *  the battery stored and gave, what the grid sold and bought, the car. */
export const DAY_ORDER: readonly DayNode[] = ['solar', 'home', 'battery', 'grid', 'car']

/** The registry's series each node is drawn from. The box keeps no car
 *  tiles, so the car has none. */
export const DAY_SERIES: Readonly<Partial<Record<DayNode, string>>> = {
  solar: 'pv_w',
  home: 'load_w',
  battery: 'battery_w',
  grid: 'grid_w',
}

/** The lane 0 field that says the home has each node. The car's is there
 *  exactly when the site has a charger. */
const NODE_FIELD: Readonly<Record<DayNode, number>> = {
  solar: FID.PV_W,
  home: FID.LOAD_W,
  battery: FID.BATTERY_W,
  grid: FID.GRID_W,
  car: FID.EV_W,
}

/** The nodes this home has, in the order a day is told. */
export function dayNodes(fields: ReadonlyMap<number, unknown>): DayNode[] {
  return DAY_ORDER.filter((n) => fields.has(NODE_FIELD[n]))
}

/** Nodes whose power runs both ways draw from a middle line. */
export function twoWay(node: DayNode): boolean {
  return node === 'battery' || node === 'grid'
}

const NBSP = ' '

/** Rounded half away from zero, as the iPhone's PowerFormat.fixed. */
export function fixed(v: number, digits: number): string {
  const scale = 10 ** digits
  const r = (Math.sign(v) * Math.round(Math.abs(v) * scale)) / scale
  return (r === 0 ? 0 : r).toFixed(digits)
}

/** "0.1 kWh", "22 kWh": one decimal under ten, none from there. */
export function kwh(wh: number): string {
  const k = Math.max(0, wh) / 1000
  return `${k >= 10 ? String(Math.round(k)) : fixed(k, 1)}${NBSP}kWh`
}

/** Energy one way and the other since a moment, in Wh. */
export interface EnergyToday {
  /** Into the site: solar made, the battery charged, bought, used. */
  inWh: number
  /** Out of the site: the battery gave, the home sold. */
  outWh: number
  /** Time inside the window the box has no record for. */
  missingMs: number
}

/** "Made 12 kWh", "Charged 5.0 kWh · discharged 4.2 kWh". */
export function dayLine(node: DayNode, e: EnergyToday): string {
  const a = kwh(e.inWh)
  const b = kwh(e.outWh)
  switch (node) {
    case 'solar': return `Made ${a}`
    case 'battery': return `Charged ${a} · discharged ${b}`
    case 'home': return `Used ${a}`
    case 'grid': return `Bought ${a} · sold ${b}`
    case 'car': return `Charged ${a}`
  }
}

/** The row's words at zero: the shape it holds until the box has said. */
export function dayShape(node: DayNode): string {
  return dayLine(node, { inWh: 0, outWh: 0, missingMs: 0 })
}

/** "40 min not recorded", once ten minutes or more are missing. */
export function dayMissing(e: EnergyToday): string | null {
  if (e.missingMs < 600_000) return null
  const minutes = Math.round(e.missingMs / 60_000)
  return `${minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} not recorded`
}

/** One step of a node's day: mean watts as shown, null for a hole. */
export interface DaySample {
  startMs: number
  stepMs: number
  /** Positive for solar making power, the battery charging, the home
   *  buying, the house using. */
  watts: number | null
  /** A hole that is only not here yet. Any other hole is one the box has
   *  no record for. */
  fetching: boolean
}

/** Watts as a node shows them: solar as what it makes. */
export function shown(node: DayNode, watts: number): number {
  return node === 'solar' ? -watts : watts
}

/**
 * One node's steps from `fromMs`.
 *
 * `pending`: the box is being asked, or has not answered yet, so every hole
 * may still fill. `knownToMs`: steps that end after it had not closed when
 * the box last answered, so they are on their way whatever the ask did.
 */
export function daySamples(
  frame: SeriesFrame | null,
  node: DayNode,
  fromMs: number,
  pending: boolean,
  knownToMs: number
): DaySample[] {
  const series = DAY_SERIES[node]
  if (!frame || !series) return []
  const column = frame.columns[frame.names.indexOf(series)]
  if (!column) return []
  const out: DaySample[] = []
  for (let i = 0; i < frame.points; i++) {
    const startMs = frame.startMs + i * frame.stepMs
    if (startMs + frame.stepMs <= fromMs) continue
    const v = column[i]
    const watts = v === undefined || v === MISSING_SAMPLE ? null : shown(node, v)
    const onItsWay = pending || startMs + frame.stepMs > knownToMs
    out.push({ startMs, stepMs: frame.stepMs, watts, fetching: watts === null && onItsWay })
  }
  return out
}

/** A mean power over a step times the step: what the box's ledger counted
 *  for it, less any hole. Only the part of a step since `fromMs` counts. */
export function sumEnergy(samples: readonly DaySample[], fromMs: number): EnergyToday {
  const e: EnergyToday = { inWh: 0, outWh: 0, missingMs: 0 }
  for (const s of samples) {
    const covered = Math.max(0, s.startMs + s.stepMs - Math.max(s.startMs, fromMs))
    if (covered <= 0) continue
    if (s.watts === null) {
      if (!s.fetching) e.missingMs += covered
      continue
    }
    const wh = (Math.abs(s.watts) * covered) / 3_600_000
    if (s.watts >= 0) e.inWh += wh
    else e.outWh += wh
  }
  return e
}

/**
 * A day the app has been told: once any step since `fromMs` has a value, or
 * once the box has answered and nothing is on its way, when its holes are
 * what it recorded. Until then null, so a day not told never reads as zero.
 */
export function told(samples: readonly DaySample[], fromMs: number, answered: boolean): EnergyToday | null {
  const any = samples.some((s) => s.watts !== null)
  if (!any && !(answered && samples.length > 0 && !samples.some((s) => s.fetching))) return null
  return sumEnergy(samples, fromMs)
}

/**
 * The box's tile still filling, less the steps that had not closed when it
 * came. The box sends such a step as energy so far over the whole step, so a
 * fifth of its mean one minute in; read as a mean it draws a drop and counts
 * short. Those steps are on their way until the box sends them closed.
 */
export function withoutFillingSteps(chunk: HistChunk, receivedAtMs: number): HistChunk {
  // A copy: unpacking views the same bytes, and the chunk is the box's.
  const columns = unpackColumns(new Uint8Array(chunk.data), chunk.series.length)
  let changed = false
  for (const column of columns) {
    for (let i = 0; i < column.length; i++) {
      if (column[i] !== MISSING_SAMPLE && chunk.startMs + (i + 1) * chunk.stepMs > receivedAtMs) {
        column[i] = MISSING_SAMPLE
        changed = true
      }
    }
  }
  if (!changed) return chunk
  const data = packColumns(columns)
  return { ...chunk, data, etag: etagOf(data) }
}

/** Local midnight of the day `ms` falls on. */
export function midnightOf(ms: number): number {
  return new Date(ms).setHours(0, 0, 0, 0)
}

/** The next local midnight: a day is 23 or 25 hours where the clocks move. */
export function nextMidnight(midnightMs: number): number {
  const d = new Date(midnightMs)
  d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** "07:00" on the 24-hour clock FTW uses, in the phone's zone or another. */
export function clock(ms: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).format(ms)
}

/** "22 NOV 23:55", for a time before today. */
export function dayAndTime(ms: number): string {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(ms)
  return `${day} ${clock(ms)}`.toUpperCase()
}

/** The end of a frame's newest step with a value in any series, or null. */
export function dataEndMs(frame: SeriesFrame | null): number | null {
  if (!frame) return null
  for (let i = frame.points - 1; i >= 0; i--) {
    if (frame.columns.some((c) => c[i] !== undefined && c[i] !== MISSING_SAMPLE)) {
      return frame.startMs + (i + 1) * frame.stepMs
    }
  }
  return null
}

/** "AS OF 14:35": where the tiles end, never later than now. */
export function dayFoot(frame: SeriesFrame | null, nowMs: number, midnightMs: number): string | null {
  const end = dataEndMs(frame)
  if (end === null) return null
  const at = Math.min(end, nowMs)
  return `AS OF ${at < midnightMs ? dayAndTime(at) : clock(at)}`
}

// ---- The car, from the box's energy ledger ----------------------------------

/** The ledger's name for energy into a car. */
export const CAR_FLOW = 'vehicle_charge'

/** One bucket of the car's energy. */
export interface CarHour {
  startMs: number
  lenMs: number
  wh: number
}

/**
 * The ledger's rows for the car, summed per bucket, oldest first. The box
 * keeps no car tiles, so `GET /api/energy/history` is where the car's day is.
 * A row the box marks invalid is not the car's energy.
 */
export function carHours(points: unknown): CarHour[] {
  const byStart = new Map<number, CarHour>()
  for (const p of Array.isArray(points) ? points : []) {
    if (!p || typeof p !== 'object') continue
    const row = p as Record<string, unknown>
    if (row['flow'] !== CAR_FLOW || row['quality'] === 'invalid') continue
    const start = row['bucket_start_ms']
    const len = row['bucket_len_ms']
    const wh = row['energy_wh']
    if (typeof start !== 'number' || typeof len !== 'number' || typeof wh !== 'number' || !Number.isFinite(wh)) continue
    const held = byStart.get(start)
    byStart.set(start, { startMs: start, lenMs: Math.max(held?.lenMs ?? 0, len), wh: (held?.wh ?? 0) + Math.max(0, wh) })
  }
  return [...byStart.values()].sort((a, b) => a.startMs - b.startMs)
}

/** The car's energy since a moment, in Wh; a bucket cut by it counts its share. */
export function carWhSince(hours: readonly CarHour[], sinceMs: number): number {
  return hours.reduce((sum, h) => {
    const covered = Math.max(0, h.startMs + h.lenMs - Math.max(h.startMs, sinceMs))
    return sum + h.wh * Math.min(1, covered / Math.max(1, h.lenMs))
  }, 0)
}

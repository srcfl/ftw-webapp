/* The plan as the strip draws it: the battery's slots with the level each
 * leaves it at, each car's windows with its goal, the prices under them and
 * the sun the box forecasts.
 *
 * The iPhone's `PlanEntry`, `PlanShare.live` and `PlanModel.forecast`. The
 * battery comes from the session's own plan (`plan.get`); a box that sends no
 * level on it gives one in the planner's document (`GET /api/mpc/plan`), which
 * also holds the sun and, on a box older than inline windows, the car's
 * windows. The goal and the deadline come from `/api/loadpoints`.
 */

import type { Plan, PriceSlot } from '$lib/protocol/messages'
import { toLoadpoint, type WireLoadpoint } from './ev'
import { soldW } from './plan'
import { chargeWindows } from '$lib/state/loadpoints.svelte'

/** Below this the battery rests, as the box's own plan reads it. */
export const IDLE_W = 100

/** One slot of the battery's plan. */
export interface EntrySlot {
  startMs: number
  durationMs: number
  /** Site sign: positive while the battery charges. */
  batteryW: number
  /** The box's reason code, never prose. */
  reason: string
  /** Where the plan leaves the battery by the slot's end, in percent. */
  levelPct: number | null
  /** What the box expects at the meter, site sign. */
  gridW: number | null
}

/** One window in which a car is planned to charge. */
export interface EntryCharge {
  loadpointId: string
  fromMs: number
  toMs: number
  energyWh: number | null
  /** The level the car charges toward, whole percent. */
  targetPct: number | null
  /** When the box means the car to reach it. */
  goalMs: number | null
}

export interface Span {
  fromMs: number
  toMs: number
}

/** Where the box's solar forecast expects the panels to make power. */
export interface Daylight {
  covered: Span
  sun: Span[]
  power: { fromMs: number; toMs: number; w: number }[]
}

export interface PlanEntry {
  /** Null when the box has sent none: "no plan yet" is not "the battery rests". */
  battery: EntrySlot[] | null
  charges: EntryCharge[]
  prices: PriceSlot[]
  currency: string
  /** The box said it could not plan and runs on safe defaults. */
  boxStale: boolean
  /** The household's zone; none reads this device's. */
  timeZone?: string | null
  daylight?: Daylight | null
}

/** Most of what the battery gives leaves the home (Anders, 4 Nov 2026). */
export function sells(s: Pick<EntrySlot, 'batteryW' | 'gridW'>): boolean {
  return s.batteryW < -IDLE_W && soldW(s) * 2 >= -s.batteryW
}

/** Whether the car on `c`'s charger charges again after it: then `c` is a
 *  step on the way, and only the last window ends at the goal. */
export function chargesAgain(entry: PlanEntry, c: EntryCharge): boolean {
  return entry.charges.some((o) => o.loadpointId === c.loadpointId && o.fromMs >= c.toMs)
}

// ---- The planner's document ------------------------------------------------

/** One slot of the planner's forecast: the sun, the home and the level. */
export interface Forecast {
  startMs: number
  durationMs: number
  /** Watts the sun is expected to make, never negative. */
  pvW: number
  loadW: number
  priceMinor: number | null
  levelPct: number | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const field = (o: unknown, k: string): unknown => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined)

/** The actions of `GET /api/mpc/plan`, or none. */
export function mpcActions(wire: unknown): unknown[] {
  const actions = field(field(wire, 'plan'), 'actions')
  return Array.isArray(actions) ? actions : []
}

/** The forecast the planner worked from, slot by slot. */
export function forecastFromMpc(actions: readonly unknown[]): Forecast[] {
  const out: Forecast[] = []
  for (const a of actions) {
    const slotStart = num(field(a, 'slot_start_ms'))
    const len = num(field(a, 'slot_len_min'))
    if (slotStart === null || len === null) continue
    const start = num(field(a, 'execution_start_ms')) ?? slotStart
    const end = slotStart + len * 60_000
    const pv = num(field(a, 'forecast_pv_w')) ?? num(field(a, 'pv_w')) ?? 0
    const load = num(field(a, 'forecast_load_w')) ?? num(field(a, 'load_w')) ?? 0
    const soc = num(field(a, 'soc'))
    out.push({
      startMs: start,
      durationMs: Math.max(0, end - start),
      pvW: Math.abs(pv),
      loadW: Math.max(0, load),
      priceMinor: num(field(a, 'price_ore')),
      levelPct: soc !== null && soc >= 0 && soc <= 1 ? soc * 100 : null,
    })
  }
  return out
}

/** Below this the forecast expects no sun worth drawing, as the dial reads it. */
const SUN_W = 10

/** The sky from the forecast: the stretch it covers, the runs with sun in
 *  them and the watts in each step. Null with no forecast. */
export function daylightFrom(forecast: readonly Forecast[]): Daylight | null {
  const sorted = forecast.filter((f) => f.durationMs > 0).sort((a, b) => a.startMs - b.startMs)
  const first = sorted[0], last = sorted[sorted.length - 1]
  if (!first || !last) return null
  const sun: Span[] = []
  const power: Daylight['power'] = []
  for (const s of sorted) {
    if (s.pvW < SUN_W) continue
    const end = s.startMs + s.durationMs
    power.push({ fromMs: s.startMs, toMs: end, w: s.pvW })
    const open = sun[sun.length - 1]
    if (open && s.startMs <= open.toMs + 1) open.toMs = Math.max(open.toMs, end)
    else sun.push({ fromMs: s.startMs, toMs: end })
  }
  return { covered: { fromMs: first.startMs, toMs: last.startMs + last.durationMs }, sun, power }
}

// ---- The cars ----------------------------------------------------------------

/** One charger's share of the plan. */
export interface CarPlan {
  id: string
  windows: { fromMs: number; toMs: number; energyWh: number | null }[]
  targetPct: number | null
  goalMs: number | null
}

/** An ISO time off the wire, or null. */
function isoMs(v: unknown): number | null {
  if (typeof v !== 'string' || v === '') return null
  const ms = Date.parse(v)
  return Number.isFinite(ms) && ms > 946_684_800_000 ? ms : null
}

/** The windows a charger reports with its status. Null from a box older than them. */
function inline(w: WireLoadpoint): CarPlan['windows'] | null {
  if (!Array.isArray(w.plan_windows)) return null
  if (w.plan_pending === true || w.plan_outdated === true) return []
  return w.plan_windows.flatMap((x: unknown) => {
    const from = num(field(x, 'start_ms')), to = num(field(x, 'end_ms')), wh = num(field(x, 'wh'))
    return from !== null && to !== null && to > from ? [{ fromMs: from, toMs: to, energyWh: wh !== null && wh >= 0 ? wh : null }] : []
  })
}

/**
 * Each charger's windows, goal and deadline. The windows the charger reports
 * with its status, else, from an older box, the planner's own slots.
 */
export function carPlans(loadpoints: readonly (WireLoadpoint & { target_time?: unknown })[], actions: readonly unknown[]): CarPlan[] {
  return loadpoints.flatMap((w) => {
    const lp = toLoadpoint(w)
    if (!lp.id) return []
    const windows = inline(w) ??
      (lp.planPending || lp.planOutdated
        ? []
        : chargeWindows(actions as Parameters<typeof chargeWindows>[0], lp.id).map((x) => ({ fromMs: x.fromMs, toMs: x.toMs, energyWh: x.energyWh ?? null })))
    return [{
      id: lp.id,
      windows,
      targetPct: lp.targetSocPct ?? lp.schedule?.socPct ?? null,
      goalMs: isoMs(w.target_time),
    }]
  })
}

// ---- The whole ---------------------------------------------------------------

export interface LiveInput {
  plan: Plan | null
  cars?: readonly CarPlan[]
  prices?: readonly PriceSlot[] | null
  currency?: string | null
  timeZone?: string | null
  daylight?: Daylight | null
  /** Stand-ins for a box that sends no level on its plan: the planner's own
   *  levels, by the slot they end. */
  forecast?: readonly Forecast[]
}

/**
 * The plan as the app holds it now. Prices come from the price window, or
 * else from the plan's own slots.
 */
export function livePlanEntry(input: LiveInput): PlanEntry {
  const { plan } = input
  const levels = (input.forecast ?? []).filter((f) => f.levelPct !== null)
  const level = (startMs: number, durationMs: number, permille: unknown): number | null => {
    const pm = num(permille)
    if (pm !== null && pm >= 0 && pm <= 1000) return pm / 10
    const end = startMs + durationMs
    return levels.find((f) => f.startMs < end && end <= f.startMs + f.durationMs + 1)?.levelPct ?? null
  }
  const battery = plan
    ? plan.slots.map((s) => ({
        startMs: s.startMs,
        durationMs: s.durationMs,
        batteryW: s.batteryW,
        reason: s.reason,
        levelPct: level(s.startMs, s.durationMs, s.socPermille),
        gridW: num(s.gridW),
      }))
    : null
  const charges: EntryCharge[] = []
  for (const car of input.cars ?? []) {
    for (const w of car.windows) {
      charges.push({ loadpointId: car.id, fromMs: w.fromMs, toMs: w.toMs, energyWh: w.energyWh, targetPct: car.targetPct, goalMs: car.goalMs })
    }
  }
  let prices = [...(input.prices ?? [])]
  if (prices.length === 0 && plan) {
    prices = plan.slots.flatMap((s) =>
      s.priceMinor === null ? [] : [{ startMs: s.startMs, durationMs: s.durationMs, spotMinor: s.priceMinor, totalMinor: s.priceMinor }])
  }
  return {
    battery,
    charges,
    prices,
    currency: input.currency || 'SEK',
    boxStale: plan?.stale ?? false,
    timeZone: input.timeZone ?? null,
    daylight: input.daylight ?? null,
  }
}

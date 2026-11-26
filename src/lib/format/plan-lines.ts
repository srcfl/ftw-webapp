/* The lines on the plan's page: the lanes' summary, what a change of the
 * person's own moved, and what the plan saves.
 *
 * The iPhone's `PlanGlance.line`, `PlanGlance.moved` and `PlanSaving`, read
 * from wave one's events.
 */

import { GRACE_MS, HORIZON_MS, WORDS, ahead, events, fill, percent, type PlanEvent } from './plan-glance'
import type { PlanEntry } from './plan-entry'
import { ZoneClock } from './zone-clock'

export const LINE_WORDS = {
  carChargesTo: '%@ car charges to %@',
  carChargesToward: '%@ car charges toward %@',
  carCharges: '%@ car charges',
  batteryCharges: '%@ battery charges',
  batteryGives: '%@ battery discharges',
  cheapest: 'cheapest %@',
  both: '%@ and %@',
  now: 'now',
  tomorrow: 'tomorrow %@',
  planned: 'Planned %@',
  movedInstead: 'New plan %@: %@ %@ instead of %@.',
  movedNew: 'New plan %@: %@ %@.',
  movedGone: 'New plan %@: no longer %@ %@.',
  movedUntil: 'New plan %@: %@ until %@ instead of %@.',
  stores: 'charges',
  gives: 'discharges',
  car: 'car charges',
  saving: 'ABOUT %@ LESS THAN NO BATTERY · TO %@',
  style: '%@ WITH THE FORECAST',
} as const

const pad = (n: number) => String(n).padStart(2, '0')

/** "02–05", "02:15–04:47", "now–05". Tomorrow is named only when the clock
 *  alone would read as later today: at 20:00 "02–04" can only be tonight. */
export function range(e: Pick<PlanEvent, 'startMs' | 'endMs'>, t: number, clock: ZoneClock, ongoingIsNow: boolean): string {
  const a = clock.wall(e.startMs), b = clock.wall(e.endMs, true)
  const whole = a.minute === 0 && b.minute === 0
  const short = (w: typeof a) => (whole ? pad(w.hour) : w.hm)
  const start = e.startMs <= t + GRACE_MS && ongoingIsNow ? LINE_WORDS.now : short(a)
  const text = `${start}–${short(b)}`
  const now = clock.wall(t)
  if (!(e.startMs > t && a.day > now.day && (a.hour > now.hour || (a.hour === now.hour && a.minute >= now.minute)))) return text
  return fill(LINE_WORDS.tomorrow, text)
}

/**
 * "02–05 car charges to 80 % · 06–09 battery discharges · cheapest 02–04":
 * the car's next charge and the battery's next move, in the order they
 * happen, then the cheap hours. Without a car, the battery's next two moves,
 * said once when they are the same.
 */
export function summaryLine(entry: PlanEntry, t: number, end: number, ongoingIsNow: boolean): string {
  if (entry.battery === null && entry.charges.length === 0) return WORDS.noPlanYet
  const clock = new ZoneClock(entry.timeZone)
  const list = events(entry, t, end)
  const car = list.find((e) => e.kind === 'car')
  const battery = list.filter((e) => e.kind === 'charge' || e.kind === 'discharge').slice(0, car ? 1 : 2)
  const actions = [...(car ? [car] : []), ...battery].sort((a, b) => a.startMs - b.startMs)
  const runs: { e: PlanEvent; when: string }[] = []
  for (const e of actions) {
    const when = range(e, t, clock, ongoingIsNow)
    const last = runs[runs.length - 1]
    if (last && last.e.kind === e.kind && e.kind !== 'car') last.when = fill(LINE_WORDS.both, last.when, when)
    else runs.push({ e, when })
  }
  const parts = runs.map(({ e, when }) => {
    if (e.kind === 'car') {
      if (e.targetPct === null) return fill(LINE_WORDS.carCharges, when)
      return fill(e.chargesAgain ? LINE_WORDS.carChargesToward : LINE_WORDS.carChargesTo, when, percent(e.targetPct))
    }
    return fill(e.kind === 'charge' ? LINE_WORDS.batteryCharges : LINE_WORDS.batteryGives, when)
  })
  if (parts.length === 0) parts.push(WORDS.nothingPlanned)
  const cheap = list.find((e) => e.kind === 'cheap')
  if (cheap) parts.push(fill(LINE_WORDS.cheapest, range(cheap, t, clock, ongoingIsNow)))
  return parts.join(' · ')
}

/**
 * What a new plan moved, in one line: "New plan 16:53: charges 22:45
 * instead of 03:45." The first move that changed, by when it starts: a run
 * of the battery's charging, its discharging or the car's charge, moved,
 * new or gone, or one that starts as before and ends at another time inside
 * the twelve hours. Null when nothing a person would see moved.
 */
export function movedLine(old: PlanEntry, next: PlanEntry, t: number): string | null {
  const clock = new ZoneClock(next.timeZone)
  const end = t + HORIZON_MS
  const before = events(old, t, end).filter((e) => e.kind !== 'cheap')
  const after = events(next, t, end).filter((e) => e.kind !== 'cheap')
  const made = ahead(t, false, t, clock)
  const word = (k: PlanEvent['kind']) => (k === 'charge' ? LINE_WORDS.stores : k === 'discharge' ? LINE_WORDS.gives : LINE_WORDS.car)
  const at = (e: PlanEvent) => ahead(e.startMs, false, t, clock)
  const until = (e: PlanEvent) => ahead(e.endMs, true, t, clock)
  const lines: { ms: number; text: string }[] = []
  for (const kind of ['charge', 'discharge', 'car'] as const) {
    // The earliest run that left and the earliest that came: a run that
    // starts within a minute of one in the other plan stayed.
    const was = before.filter((e) => e.kind === kind), now = after.filter((e) => e.kind === kind)
    const stayed = (e: PlanEvent, other: PlanEvent[]) => other.some((o) => Math.abs(o.startMs - e.startMs) < 60_000)
    const gone = was.find((e) => !stayed(e, now)), came = now.find((e) => !stayed(e, was))
    if (gone && came) lines.push({ ms: Math.min(gone.startMs, came.startMs), text: fill(LINE_WORDS.movedInstead, made, word(kind), at(came), at(gone)) })
    else if (came) lines.push({ ms: came.startMs, text: fill(LINE_WORDS.movedNew, made, word(kind), at(came)) })
    else if (gone) lines.push({ ms: gone.startMs, text: fill(LINE_WORDS.movedGone, made, word(kind), at(gone)) })
    // A run that stayed but ends at another time, where the twelve hours
    // show its end. Runs pair one to one, those that kept their end first.
    const free = now.map((_, i) => i)
    const take = (a: PlanEvent, sameEnd: boolean): PlanEvent | null => {
      const k = free.findIndex((i) => Math.abs(now[i]!.startMs - a.startMs) < 60_000 && (!sameEnd || Math.abs(now[i]!.endMs - a.endMs) < 60_000))
      return k < 0 ? null : now[free.splice(k, 1)[0]!]!
    }
    const ended = was.filter((a) => take(a, true) === null)
    for (const a of ended) {
      const b = take(a, false)
      if (!b) continue
      const first = Math.min(a.endMs, b.endMs)
      if (first >= end) continue
      lines.push({ ms: first, text: fill(LINE_WORDS.movedUntil, made, word(kind), until(b), until(a)) })
      break
    }
  }
  return lines.length ? lines.reduce((a, b) => (b.ms < a.ms ? b : a)).text : null
}

// ---- What the plan saves ------------------------------------------------------

/**
 * What the plan is worth, as the box's planner reckons it: its own cost for
 * the hours it covers against the same hours with no battery. Said only when
 * the plan ends about where it starts, because a plan that ends emptier has
 * spent stored energy and the plain difference would flatter it.
 */
export interface PlanSaving {
  /** The plan's cost and the no-battery cost, minor units. */
  costMinor: number
  noBatteryMinor: number
  /** The battery's level when the plan starts and where it leaves it, 0 to 1. */
  startLevel: number
  endLevel: number
  /** Where the plan's hours end. */
  endMs: number
}

/** How far the end may sit from the start and still compare honestly. */
export const LEVEL_SLACK = 0.05

/** The saving in minor units, or null when it cannot be said honestly. */
export function savedMinor(s: PlanSaving): number | null {
  if (![s.costMinor, s.noBatteryMinor, s.startLevel, s.endLevel].every(Number.isFinite)) return null
  if (Math.abs(s.endLevel - s.startLevel) > LEVEL_SLACK + 1e-9) return null
  const saved = s.noBatteryMinor - s.costMinor
  return saved >= 100 ? saved : null
}

const MAJOR: Record<string, string> = { SEK: 'KR', NOK: 'KR', DKK: 'KR', EUR: '€', PLN: 'ZŁ', CZK: 'KČ', HUF: 'FT', RON: 'LEI' }

/** "ABOUT 28 KR LESS THAN NO BATTERY · TO THU 24:00", or null. */
export function savingLine(s: PlanSaving | null, currency: string, t: number, timeZone?: string | null): string | null {
  const saved = s ? savedMinor(s) : null
  if (!s || saved === null) return null
  const clock = new ZoneClock(timeZone)
  const amount = `${Math.round(saved / 100)} ${MAJOR[currency.toUpperCase()] ?? currency.toUpperCase()}`
  const w = clock.wall(s.endMs, true)
  const until = w.day === clock.wall(t).day ? w.hm : `${clock.weekday(w.hour === 24 ? s.endMs - 1 : s.endMs).toUpperCase()} ${w.hm}`
  return fill(LINE_WORDS.saving, amount, until)
}

/** The planner's own reckoning, from `GET /api/mpc/plan`'s plan. */
export function savingFromMpc(wire: unknown): PlanSaving | null {
  const plan = field(wire, 'plan')
  const actions = field(plan, 'actions')
  const last = Array.isArray(actions) ? actions[actions.length - 1] : undefined
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const cost = n(field(plan, 'total_cost_ore')), none = n(field(field(plan, 'baselines'), 'no_battery_ore'))
  const start = n(field(plan, 'initial_soc')), end = n(field(last, 'soc'))
  const slot = n(field(last, 'slot_start_ms')), len = n(field(last, 'slot_len_min'))
  if (cost === null || none === null || start === null || end === null || slot === null || len === null) return null
  return { costMinor: cost, noBatteryMinor: none, startLevel: start, endLevel: end, endMs: slot + len * 60_000 }
}

function field(o: unknown, k: string): unknown {
  return o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined
}

/** "CAREFUL WITH THE FORECAST" when the style is not balanced; null when it is. */
export function styleLine(style: { key: string; name: string } | null): string | null {
  if (!style || style.key === 'balanced') return null
  return fill(LINE_WORDS.style, style.name).toUpperCase()
}

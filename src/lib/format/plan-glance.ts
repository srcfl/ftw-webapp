/* The plan at a glance: what happens over the next hours, as a few events
 * and in one sentence, from a `PlanEntry` alone.
 *
 * The iPhone's `PlanGlance`, the part Now's strip reads. A plan is intent,
 * not prophecy: the box replans every quarter of an hour, so a plan from a
 * box out of reach, or an hour old, goes grey, says when it was made and
 * stops saying "until".
 */

import { unitFor } from '$vendor/ftw/price-units.js'
import { IDLE_W, chargesAgain, type PlanEntry } from './plan-entry'
import { ZoneClock } from './zone-clock'
import type { PriceSlot } from '$lib/protocol/messages'

export const HOUR_MS = 3_600_000
export const HORIZON_MS = 12 * HOUR_MS
/** Past this, a kept plan is old: four plans ago. */
export const STALE_AFTER_MS = 60 * 60_000
/** A cheapest block worth naming is this much below the average ahead. */
export const CHEAP_SHARE = 0.85
/** A screen marks the minute: something starting within it is happening now. */
export const GRACE_MS = 60_000

export type EventKind = 'car' | 'charge' | 'discharge' | 'cheap'

export interface PlanEvent {
  kind: EventKind
  startMs: number
  endMs: number
  /** The most the battery or car moves in it, never signed. */
  peakW: number | null
  targetPct: number | null
  energyWh: number | null
  /** The box's reason code for the battery's first slot in it. */
  reason: string | null
  /** Where the battery's run leaves it, in percent. */
  endLevelPct: number | null
  /** When the car is meant to reach `targetPct`. */
  goalMs: number | null
  /** The car charges again after this window: a step toward its goal. */
  chargesAgain: boolean
}

function event(e: Partial<PlanEvent> & Pick<PlanEvent, 'kind' | 'startMs' | 'endMs'>): PlanEvent {
  return {
    peakW: null, targetPct: null, energyWh: null, reason: null, endLevelPct: null, goalMs: null, chargesAgain: false,
    ...e,
  }
}

export function action(w: number): 'charge' | 'discharge' | null {
  return w > IDLE_W ? 'charge' : w < -IDLE_W ? 'discharge' : null
}

/** The contiguous run of `hours` with the lowest mean price. */
export function cheapestBlock(slots: readonly PriceSlot[], hours: number): { meanMinor: number; startMs: number; endMs: number } | null {
  const need = hours * HOUR_MS
  let best: { meanMinor: number; startMs: number; endMs: number } | null = null
  for (let i = 0; i < slots.length; i++) {
    let span = 0, sum = 0, count = 0
    for (let j = i; j < slots.length && span < need; j++) {
      if (j > i && slots[j]!.startMs !== slots[j - 1]!.startMs + slots[j - 1]!.durationMs) break
      span += slots[j]!.durationMs
      sum += slots[j]!.totalMinor
      count++
    }
    if (span < need || count === 0) continue
    const mean = sum / count
    if (!best || mean < best.meanMinor) best = { meanMinor: mean, startMs: slots[i]!.startMs, endMs: slots[i]!.startMs + span }
  }
  return best
}

/** The priced slots that reach past `t` and start before `end`, in order. */
export function pricesIn(entry: PlanEntry, t: number, end: number): PriceSlot[] {
  return entry.prices
    .filter((p) => Number.isFinite(p.totalMinor) && p.durationMs > 0 && p.startMs + p.durationMs > t && p.startMs < end)
    .sort((a, b) => a.startMs - b.startMs)
}

/** The cheapest two hours ahead, when they stand out from the rest. */
export function cheapest(entry: PlanEntry, t: number, end: number): { meanMinor: number; startMs: number; endMs: number } | null {
  const ahead = pricesIn(entry, t, end)
  if (ahead.length < 2) return null
  const block = cheapestBlock(ahead, 2)
  if (!block) return null
  const mean = ahead.reduce((s, p) => s + p.totalMinor, 0) / ahead.length
  return block.meanMinor < mean * CHEAP_SHARE || block.meanMinor < 0 ? block : null
}

/**
 * What happens between `t` and `end`, in order: the battery's runs of
 * charging and discharging, each car's windows, and the cheapest two hours
 * when they stand out. A run under way starts at `t`; one that goes on past
 * `end` keeps its own end, so a time on screen is always one the box planned.
 */
export function events(entry: PlanEntry, t: number, end: number): PlanEvent[] {
  const out: PlanEvent[] = []
  const slots = (entry.battery ?? []).filter((s) => s.startMs + s.durationMs > t).sort((a, b) => a.startMs - b.startMs)
  let i = 0
  while (i < slots.length) {
    const kind = action(slots[i]!.batteryW)
    let j = i
    let peak = Math.abs(slots[i]!.batteryW)
    while (j + 1 < slots.length && action(slots[j + 1]!.batteryW) === kind &&
      slots[j + 1]!.startMs <= slots[j]!.startMs + slots[j]!.durationMs + 1) {
      j++
      peak = Math.max(peak, Math.abs(slots[j]!.batteryW))
    }
    if (kind && slots[i]!.startMs < end) {
      out.push(event({
        kind, startMs: Math.max(t, slots[i]!.startMs), endMs: slots[j]!.startMs + slots[j]!.durationMs,
        peakW: peak, reason: slots[i]!.reason, endLevelPct: slots[j]!.levelPct,
      }))
    }
    i = j + 1
  }
  for (const c of entry.charges) {
    if (!(c.toMs > t && c.fromMs < end)) continue
    out.push(event({
      kind: 'car', startMs: Math.max(t, c.fromMs), endMs: c.toMs,
      peakW: c.energyWh === null ? null : (c.energyWh * HOUR_MS) / Math.max(1, c.toMs - c.fromMs),
      targetPct: c.targetPct, energyWh: c.energyWh, goalMs: c.goalMs, chargesAgain: chargesAgain(entry, c),
    }))
  }
  const cheap = cheapest(entry, t, end)
  if (cheap) out.push(event({ kind: 'cheap', startMs: Math.max(t, cheap.startMs), endMs: cheap.endMs }))
  return out.sort((a, b) => a.startMs - b.startMs || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0))
}

/**
 * Where the plan the box sent ends, for a strip over the whole plan: its
 * last battery slot or car window, at least twelve hours on, and never past
 * the end of tomorrow.
 */
export function reach(entry: PlanEntry, t: number, clock = new ZoneClock(entry.timeZone)): number {
  const ends = [
    ...(entry.battery ?? []).map((s) => s.startMs + s.durationMs),
    ...entry.charges.map((c) => c.toMs),
  ]
  // Two local midnights on, wherever a change of clock moved the second.
  const tomorrowEnds = clock.alignDown(clock.alignDown(t, 24 * HOUR_MS) + 51 * HOUR_MS, 24 * HOUR_MS)
  return Math.max(t + HORIZON_MS, Math.min(ends.length ? Math.max(...ends) : t, tomorrowEnds))
}

// ---- What a screen shows ---------------------------------------------------

export type PlanState =
  /** A plan this recent says what happens now. */
  | 'plan'
  /** Older than an hour, or from a box out of reach: grey, dated, no "until". */
  | 'old'
  /** The box itself could not plan. */
  | 'boxStale'
  /** The box has not answered yet: the shape of the line, and no claim. */
  | 'waiting'

export interface PlanMoment {
  atMs: number
  state: PlanState
  /** When the plan on screen came, for a kept one. Null for the box's own word now. */
  readAtMs: number | null
  /** Where the moment looks to. */
  toMs: number
  events: PlanEvent[]
  /** The next thing the box will do and what follows, in one or two sentences. */
  nextText: string
  /** `nextText` one clause shorter each, for a width with no room for it. */
  nextShorter: string[]
  /** Waiting with nothing to say yet: the line is drawn as its shape. */
  placeholder: boolean
  /** Old, unmade or unanswered: every mark in ink3. */
  grey: boolean
  timeZone: string | null
}

/** Now's own reading, straight from the session. `toMs` looks past twelve hours. */
export function liveMoment(entry: PlanEntry, nowMs: number, toMs?: number): PlanMoment {
  return moment(entry, entry.boxStale ? 'boxStale' : 'plan', null, nowMs, toMs)
}

/** The plan the session still holds from `readAtMs`, while the box is out of
 *  reach or has not answered again: dated, and old once an hour has gone or
 *  at once from a box out of reach. */
export function keptMoment(entry: PlanEntry, readAtMs: number, nowMs: number, unreachable = false, toMs?: number): PlanMoment {
  const state: PlanState = entry.boxStale ? 'boxStale' : unreachable || nowMs - readAtMs >= STALE_AFTER_MS ? 'old' : 'plan'
  return moment(entry, state, readAtMs, nowMs, toMs)
}

/** Before the box's first answer. `note` says what happens instead. */
export function waitingMoment(entry: PlanEntry, nowMs: number, note: string | null = null, toMs?: number): PlanMoment {
  const m = moment(entry, 'waiting', null, nowMs, toMs)
  return note ? { ...m, nextText: note, placeholder: false } : m
}

function moment(entry: PlanEntry, state: PlanState, readAtMs: number | null, t: number, toMs?: number): PlanMoment {
  const clock = new ZoneClock(entry.timeZone)
  const end = toMs ?? t + HORIZON_MS
  const list = events(entry, t, end)
  let nextText: string
  let nextShorter: string[] = []
  switch (state) {
    case 'boxStale':
      nextText = WORDS.boxStale
      break
    case 'waiting':
      nextText = WORDS.reading
      break
    default:
      if (entry.battery === null && entry.charges.length === 0) {
        nextText = WORDS.noPlanYet
      } else {
        const now = state === 'plan'
        nextText = sentence(list, entry, t, clock, now)
        nextShorter = shorter(list, entry, t, clock, now, nextText)
      }
  }
  return {
    atMs: t, state, readAtMs, toMs: end, events: list, nextText, nextShorter,
    placeholder: state === 'waiting', grey: state !== 'plan', timeZone: entry.timeZone ?? null,
  }
}

// ---- The sentence ------------------------------------------------------------

/** Every sentence the strip says. The iPhone's English, word for word. */
export const WORDS = {
  noPlanYet: 'No plan from your box yet',
  reading: 'Reading the plan from your box…',
  boxStale: "Your box couldn't plan ahead · it runs on safe defaults",
  nothingPlanned: 'Nothing planned for 12 hours',
  storesUntil: 'Battery *charges* until %@',
  givesUntil: 'Battery *discharges* until %@',
  carUntil: 'Car *charges* until %@',
  storesAt: 'Battery *charges* %@',
  givesAt: 'Battery *discharges* %@',
  carAt: 'Car *charges* %@',
  toPercent: '%@, to %@',
  towardLater: '%@ and later, toward %@',
  towardLaterBy: '%@ and later, toward %@ by %@',
  sentence: '%@.',
  thenStores: 'Then *charges* %@',
  thenGives: 'Then *discharges* %@',
  thenBatteryStores: 'Then the battery *charges* %@',
  thenBatteryGives: 'Then the battery *discharges* %@',
  thenCar: 'Then the car *charges* %@',
  whyDear: '%@, when power costs up to %@',
  whyCheap: '%@ for %@',
  whyPaid: '%@, when you are paid to use power',
  whySun: '%@ from spare sun',
  whySell: '%@, as selling pays',
  whyLimit: '%@ to hold the grid limit',
  levelDown: '%@, and leaves %@',
  levelUp: '%@, and reaches %@',
  tomorrow: 'tomorrow %@',
} as const

/** Fill each "%@" in turn. */
export function fill(template: string, ...args: string[]): string {
  let out = template
  for (const a of args) {
    const at = out.indexOf('%@')
    if (at < 0) break
    out = out.slice(0, at) + a + out.slice(at + 2)
  }
  return out
}

/** The words without the marks that colour a verb. */
const plain = (marked: string) => marked.replaceAll('*', '')

/** "80 %", with a space that does not break. */
export function percent(v: number): string {
  return `${Math.round(v)} %`
}

/** A figure to the currency's decimals, no decimals from a hundred up. */
export function priceText(minor: number, currency: string): string {
  const unit = unitFor(currency)
  const shown = minor * unit.scale
  return shown.toFixed(Math.abs(shown) >= 100 ? 0 : unit.decimals)
}

/** Now's figure: whole öre or cents, the unit's decimals for a currency
 *  counted in whole units per kWh. */
export function priceWhole(minor: number, currency: string): string {
  const unit = unitFor(currency)
  return (minor * unit.scale).toFixed(unit.scale < 1 ? unit.decimals : 0)
}

/** "01:00", or "tomorrow 15:00" where the clock alone would read as later today. */
export function ahead(ms: number, asEnd: boolean, t: number, clock: ZoneClock): string {
  const a = clock.wall(ms, asEnd)
  const now = clock.wall(t)
  if (a.day > now.day && (a.hour > now.hour || (a.hour === now.hour && a.minute >= now.minute))) return fill(WORDS.tomorrow, a.hm)
  return a.hm
}

/** "13:05", or "Tue 24:00" when that is not the moment's day. */
function at(ms: number, asEnd: boolean, t: number, clock: ZoneClock): string {
  const w = clock.wall(ms, asEnd)
  if (w.day === clock.wall(t).day) return w.hm
  return `${clock.weekday(asEnd && w.hour === 24 ? ms - 1 : ms)} ${w.hm}`
}

/** Whether `e` is under way at `t`, give or take the minute a screen marks. */
export function started(e: PlanEvent, t: number): boolean {
  return e.startMs <= t + GRACE_MS
}

/** Whether where a battery run leaves it is news: emptied to the lowest point
 *  ahead, or full. */
function isNews(e: PlanEvent, entry: PlanEntry, t: number): boolean {
  if (e.endLevelPct === null) return false
  if (e.kind === 'charge') return e.endLevelPct >= 98
  if (e.kind !== 'discharge') return false
  const ahead = (entry.battery ?? [])
    .filter((s) => s.startMs + s.durationMs > t && s.startMs < t + HORIZON_MS && s.levelPct !== null)
    .map((s) => s.levelPct!)
  return ahead.length > 0 && e.endLevelPct <= Math.min(...ahead) + 2
}

/** One event as a sentence, its verb marked, with its reason and, for a
 *  battery run, where it leaves the battery. */
export function clause(e: PlanEvent, entry: PlanEntry, t: number, clock: ZoneClock, ongoingIsNow: boolean, level = true, reason = true): string {
  const start = ahead(e.startMs, false, t, clock)
  const end = ahead(e.endMs, true, t, clock)
  const span = `${start}–${clock.wall(e.endMs, true).hm}`
  const under = started(e, t) && ongoingIsNow
  const lead = e.kind === 'charge'
    ? fill(under ? WORDS.storesUntil : WORDS.storesAt, under ? end : span)
    : e.kind === 'discharge'
      ? fill(under ? WORDS.givesUntil : WORDS.givesAt, under ? end : span)
      : fill(under ? WORDS.carUntil : WORDS.carAt, under ? end : span)
  let text = reason ? why(e, lead, entry, t, clock) : lead
  if (level && e.endLevelPct !== null && (e.kind === 'charge' || e.kind === 'discharge')) {
    text = fill(e.kind === 'charge' ? WORDS.levelUp : WORDS.levelDown, text, percent(e.endLevelPct))
  }
  return fill(WORDS.sentence, text)
}

/** The box's reason, said as what drives it: the price, the sun, selling,
 *  the grid limit or the car's goal. No price to show leaves the clause bare. */
function why(e: PlanEvent, lead: string, entry: PlanEntry, t: number, clock: ZoneClock): string {
  if (e.kind === 'car') {
    if (e.targetPct === null) return lead
    if (!e.chargesAgain) return fill(WORDS.toPercent, lead, percent(e.targetPct))
    if (e.goalMs === null || e.goalMs <= e.endMs) return fill(WORDS.towardLater, lead, percent(e.targetPct))
    return fill(WORDS.towardLaterBy, lead, percent(e.targetPct), at(e.goalMs, true, t, clock))
  }
  const under = entry.prices.filter((p) => Number.isFinite(p.totalMinor) && p.startMs < e.endMs && p.startMs + p.durationMs > e.startMs)
  const price = (m: number) => `${priceText(Math.abs(m), entry.currency)} ${unitFor(entry.currency).label}`
  if (e.kind === 'discharge') {
    if (e.reason === 'export_paid') return fill(WORDS.whySell, lead)
    if (e.reason === 'peak_shaving') return fill(WORDS.whyLimit, lead)
    if (under.length === 0) return lead
    return fill(WORDS.whyDear, lead, price(Math.max(...under.map((p) => p.totalMinor))))
  }
  if (e.kind === 'charge') {
    if (e.reason === 'solar_surplus') return fill(WORDS.whySun, lead)
    if (under.length === 0) return lead
    const mean = under.reduce((s, p) => s + p.totalMinor, 0) / under.length
    return mean < 0 ? fill(WORDS.whyPaid, lead) : fill(WORDS.whyCheap, lead, price(mean))
  }
  return lead
}

/** The next thing the box will do and why, then the one after it and why.
 *  A plan that may no longer hold (`ongoingIsNow` false) never says "until". */
function sentence(list: PlanEvent[], entry: PlanEntry, t: number, clock: ZoneClock, ongoingIsNow: boolean): string {
  const actions = list.filter((e) => e.kind !== 'cheap')
  const first = actions[0]
  if (!first) return WORDS.nothingPlanned
  let text = plain(clause(first, entry, t, clock, ongoingIsNow, isNews(first, entry, t)))
  const then = actions[1]
  if (then) {
    const when = ahead(then.startMs, false, t, clock)
    const battery = first.kind === 'charge' || first.kind === 'discharge'
    const lead = then.kind === 'charge'
      ? (battery ? WORDS.thenStores : WORDS.thenBatteryStores)
      : then.kind === 'discharge'
        ? (battery ? WORDS.thenGives : WORDS.thenBatteryGives)
        : WORDS.thenCar
    text += ' ' + plain(fill(WORDS.sentence, why(then, fill(lead, when), entry, t, clock)))
  }
  return text
}

/** The first sentence alone, then without where it leaves the battery, then
 *  without its reason: each shorter than the last. */
function shorter(list: PlanEvent[], entry: PlanEntry, t: number, clock: ZoneClock, ongoingIsNow: boolean, whole: string): string[] {
  const first = list.find((e) => e.kind !== 'cheap')
  if (!first) return []
  const forms = [
    clause(first, entry, t, clock, ongoingIsNow, isNews(first, entry, t)),
    clause(first, entry, t, clock, ongoingIsNow, false),
    clause(first, entry, t, clock, ongoingIsNow, false, false),
  ].map(plain)
  const out: string[] = []
  for (const f of forms) if (f.length < (out[out.length - 1] ?? whole).length) out.push(f)
  return out
}

/** What the box does now when it is not the plan, for the line under the
 *  strip: `Discharging 1.2 kW. The plan said: charge 2.6 kW. Why.` and its
 *  shorter forms. Null while the batteries follow the plan. */
export function offPlanSentence(words: { now: string; plan: string; why: string } | null): { text: string; shorter: string[] } | null {
  if (!words) return null
  return {
    text: [`${words.now}.`, `${words.plan}.`, words.why].filter(Boolean).join(' '),
    shorter: [`${words.now}. ${words.plan}.`, `${words.now}, not as planned.`],
  }
}

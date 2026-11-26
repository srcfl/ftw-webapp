/* The plan dial: a clock. One turn is twelve hours, 12 at the top and 6 at
 * the bottom, so 18:00 sits straight down. The face opens on the twelve
 * hours from now. A finger that runs on past their end turns the face to
 * the next twelve, drawn whole at once as far as the plan reaches, and back
 * across the seam to these. Each quarter hour is one tick: its length is
 * the battery's planned power, its colour what the battery does then, its
 * outer end the grid's magenta as far as the home sells. A dotted arc marks
 * the car's charging. The sun is an area in from the rim, from the box's
 * own forecast, never from astronomy.
 *
 * The iPhone's `PlanDial`. Worked out once per plan and minute, so a finger
 * only reads a table.
 */

import { unitFor } from '$vendor/ftw/price-units.js'
import { chargesAgain, type PlanEntry, type Span } from './plan-entry'
import { cheapest, percent, priceText } from './plan-glance'
import { QUARTER_MS, covering } from './plan-strip'
import { soldW } from './plan'
import { formatPower } from './power'
import { ZoneClock } from './zone-clock'

/** One turn: twelve hours of quarters, as on a clock. */
export const DIAL_QUARTERS = 48
/** A tick at full length stands for at least this much power, so a trickle
 *  never looks like the battery's most. */
const LEAST_FULL_W = 1_000
/** Within this of zero the battery waits, as the plan reads it. */
const IDLE_W = 100
/** An hour this close to now or to the turn's ends is left off: closer, its
 *  figure would sit on the hand or the seam. */
const HOUR_CLEAR_MS = 15 * 60_000
const HOUR_MS = 3_600_000
const TURN = 2 * Math.PI
/** How much of the turn, up to the seam, fades: three hours. */
export const TURN_FADE_SHARE = 0.25
/** The strength left of a mark at the very end of the turn. */
export const TURN_FADE_FLOOR = 0.25

export const DIAL_WORDS = {
  stores: 'CHARGES · %@',
  gives: 'DISCHARGES · %@',
  givesSells: 'DISCHARGES · SELLS %@',
  waits: 'WAITS',
  noPlan: 'NO PLAN',
  car: 'CAR',
  carTo: 'CAR TO %@',
  noPrice: 'NO PRICE YET',
  planned: 'PLANNED %@',
  plannedOld: 'PLAN FROM %@ · OLD',
  cheapest: 'CHEAPEST %@ · %@',
  tomorrow: 'TOMORROW',
  title: 'Plan dial',
} as const

/** What a finger hears read out, as the iPhone's VoiceOver words. */
const SPOKEN = {
  batteryStores: 'Battery charges',
  batteryGives: 'Battery discharges',
  batteryWaits: 'Battery waits',
  selling: 'selling',
  noPlan: 'No plan',
  carCharges: 'car charges',
  carGoal: 'car %@',
  cheapest: 'cheapest',
  noPrice: 'no price yet',
} as const

const fill = (template: string, ...args: string[]) => args.reduce((t, a) => t.replace('%@', a), template)

/** "3.0 kW", "500 W". */
function watts(w: number): string {
  const p = formatPower(w)
  return `${p.text} ${p.unit}`
}

export type DialBattery = 'stores' | 'gives' | 'waits'

export interface DialQuarter {
  startMs: number
  /** Minor units per kWh, the consumer total. Null before the market priced it. */
  minor: number | null
  battery: DialBattery
  /** The battery's planned power, site sign. Null without a plan. */
  batteryW: number | null
  car: boolean
  /** The goal, on the last quarter of the car's last window: said once. */
  carGoalPct: number | null
  /** Where the plan leaves the battery by the quarter's end. */
  levelPct: number | null
  /** The sun the box's forecast expects in the quarter; null where none. */
  sunW: number | null
  /** What of the battery's discharge the plan expects the home to sell. */
  soldW: number
}

/** A whole hour on the face: where it sits and its label, "18". */
export interface DialHour {
  angle: number
  label: string
}

/** What a dial holds once worked out, whatever turn it shows. */
interface Core {
  firstMs: number
  quarters: DialQuarter[]
  fullW: number
  sunFullW: number
  nowMs: number
  currency: string
  clock: ZoneClock
  cheapest: [number, number] | null
  cheapestText: string | null
  hasPlan: boolean
  sun: Span[]
  times: string[]
  tomorrowFrom: number
  prices: string[]
  doing: string[]
}

export class PlanDial {
  readonly #c: Core
  /** The first quarter on the face: 0 for the twelve hours from now, 48 for
   *  the twelve after, once a finger has turned it on. */
  readonly offset: number
  #hours: DialHour[] | null = null

  private constructor(core: Core, offset: number) {
    this.#c = core
    this.offset = offset
  }

  /**
   * The dial at `nowMs`. `untilMs` runs the quarters on past twelve hours to
   * that time, so a finger can turn the face on into the rest of the plan;
   * the face itself is always twelve hours.
   */
  static build(plan: PlanEntry | null, nowMs: number, untilMs?: number | null): PlanDial {
    const clock = new ZoneClock(plan?.timeZone)
    const first = clock.alignDown(nowMs, QUARTER_MS)
    const count = untilMs == null ? DIAL_QUARTERS : Math.max(DIAL_QUARTERS, Math.ceil((untilMs - first) / QUARTER_MS))
    const startMs = (i: number) => first + i * QUARTER_MS
    const toMs = startMs(count)
    const indexAt = (ms: number) => (ms >= first && ms < toMs ? Math.floor((ms - first) / QUARTER_MS) : null)

    const currency = plan?.currency || 'SEK'
    const prices = (plan?.prices ?? []).filter((p) => Number.isFinite(p.totalMinor)).sort((a, b) => a.startMs - b.startMs)
    const battery = [...(plan?.battery ?? [])].sort((a, b) => a.startMs - b.startMs)
    const charges = plan?.charges ?? []
    const power = [...(plan?.daylight?.power ?? [])].sort((a, b) => a.fromMs - b.fromMs)

    // What holds in the part of a quarter still to come: the box starts its
    // plan the moment it makes it, so the first slot often begins inside the
    // quarter running now.
    const from = (i: number) => Math.max(startMs(i), nowMs)
    const minors = Array.from({ length: count }, (_, i) => covering(prices, from(i), startMs(i + 1))?.totalMinor ?? null)
    const sunW = (i: number): number | null => {
      const mid = (from(i) + startMs(i + 1)) / 2
      let at: (typeof power)[number] | null = null
      for (const p of power) {
        if (p.fromMs > mid) break
        at = p
      }
      return at && mid < at.toMs ? at.w : null
    }

    const goals = new Map<number, number>()
    for (const c of charges) {
      if (!(c.toMs > first && c.fromMs < toMs) || (plan && chargesAgain(plan, c)) || c.targetPct === null) continue
      const i = indexAt(c.toMs - 1)
      if (i !== null) goals.set(i, c.targetPct)
    }

    const quarters: DialQuarter[] = minors.map((minor, i) => {
      const slot = covering(battery, from(i), startMs(i + 1))
      const w = slot?.batteryW ?? null
      const start = startMs(i), end = startMs(i + 1)
      return {
        startMs: start,
        minor,
        battery: w === null ? 'waits' : w > IDLE_W ? 'stores' : w < -IDLE_W ? 'gives' : 'waits',
        batteryW: w,
        car: charges.some((c) => c.fromMs < end && c.toMs > start),
        carGoalPct: goals.get(i) ?? null,
        levelPct: slot?.levelPct ?? null,
        sunW: sunW(i),
        soldW: slot ? soldW(slot) : 0,
      }
    })

    // The cheapest two hours of all the quarters ahead: with the whole plan,
    // the ones Now's and the lanes' sentence name.
    const unit = unitFor(currency)
    const figure = (m: number) => priceText(Math.abs(m), currency)
    let cheap: [number, number] | null = null
    let cheapestText: string | null = null
    const block = plan ? cheapest(plan, nowMs, toMs) : null
    if (block) {
      const a = indexAt(Math.max(block.startMs, nowMs)), b = indexAt(Math.min(block.endMs, toMs) - 1)
      if (a !== null && b !== null && a <= b) {
        cheap = [a, b]
        cheapestText = fill(DIAL_WORDS.cheapest, `${clock.label(block.startMs)}–${clock.label(block.endMs)}`, `${figure(block.meanMinor)} ${unit.label.toUpperCase()}`)
      }
    }

    // A time from the next midnight on is tomorrow's, named apart from the
    // time so neither is cut to fit.
    const midnight = nowMs + (1440 - clock.minuteOfDay(nowMs)) * 60_000
    const tomorrowFrom = quarters.findIndex((q) => q.startMs >= midnight)
    const perKwh = unit.perKwh.toUpperCase()

    const core: Core = {
      firstMs: first,
      quarters,
      fullW: Math.max(LEAST_FULL_W, ...quarters.map((q) => (q.batteryW === null ? 0 : Math.abs(q.batteryW)))),
      sunFullW: Math.max(LEAST_FULL_W, ...power.map((p) => p.w)),
      nowMs,
      currency,
      clock,
      cheapest: cheap,
      cheapestText,
      hasPlan: battery.length > 0,
      // The forecast from now on: a guess at the sun gone by says nothing.
      sun: (plan?.daylight?.sun ?? []).flatMap((s) => {
        const lo = Math.max(s.fromMs, nowMs), hi = Math.min(s.toMs, toMs)
        return lo < hi ? [{ fromMs: lo, toMs: hi }] : []
      }),
      times: quarters.map((q, i) => clock.label(i === 0 ? nowMs : q.startMs)),
      tomorrowFrom: tomorrowFrom < 0 ? count : tomorrowFrom,
      prices: minors.map((m) => (m === null ? DIAL_WORDS.noPrice : `${figure(m)} ${perKwh}`)),
      doing: quarters.map((q) => {
        const parts: string[] = []
        if (q.batteryW === null) parts.push(DIAL_WORDS.noPlan)
        else if (q.battery === 'stores') parts.push(fill(DIAL_WORDS.stores, watts(q.batteryW).toUpperCase()))
        else if (q.battery === 'gives' && q.soldW > 0) parts.push(fill(DIAL_WORDS.givesSells, watts(q.soldW).toUpperCase()))
        else if (q.battery === 'gives') parts.push(fill(DIAL_WORDS.gives, watts(q.batteryW).toUpperCase()))
        else parts.push(DIAL_WORDS.waits)
        if (q.levelPct !== null) parts.push(percent(q.levelPct))
        if (q.carGoalPct !== null) parts.push(fill(DIAL_WORDS.carTo, percent(q.carGoalPct)))
        else if (q.car) parts.push(DIAL_WORDS.car)
        return parts.join(' · ')
      }),
    }
    return new PlanDial(core, 0)
  }

  get quarters(): readonly DialQuarter[] { return this.#c.quarters }
  get nowMs(): number { return this.#c.nowMs }
  get fullW(): number { return this.#c.fullW }
  get sunFullW(): number { return this.#c.sunFullW }
  get hasPlan(): boolean { return this.#c.hasPlan }
  get sun(): readonly Span[] { return this.#c.sun }
  get cheapest(): [number, number] | null { return this.#c.cheapest }
  /** "CHEAPEST 00:00–02:00 · 28.5 ÖRE", when the cheapest hours stand out. */
  get cheapestText(): string | null { return this.#c.cheapestText }
  /** The first quarter on the next day by the household's clock. */
  get tomorrowFrom(): number { return this.#c.tomorrowFrom }
  /** Per quarter: "14:30", "98 ÖRE/KWH", "CHARGES · 3.0 KW · CAR". */
  get times(): readonly string[] { return this.#c.times }
  get prices(): readonly string[] { return this.#c.prices }
  get doing(): readonly string[] { return this.#c.doing }

  startMs(i: number): number { return this.#c.firstMs + i * QUARTER_MS }
  endMs(i: number): number { return this.startMs(i + 1) }
  /** The quarter that holds `ms`, or null outside the dial. */
  index(ms: number): number | null {
    const i = Math.floor((ms - this.#c.firstMs) / QUARTER_MS)
    return i >= 0 && i < this.#c.quarters.length ? i : null
  }

  // ---- Turning on -------------------------------------------------------------

  /** The face turned on to begin at quarter `o`, held to the turns the plan reaches. */
  wound(o: number): PlanDial {
    const at = Math.min(Math.max(0, o), this.maxOffset)
    return at === this.offset ? this : new PlanDial(this.#c, at)
  }

  /** Where the face begins with quarter `i` under a finger: the start of the
   *  turn of twelve hours that holds it. */
  offsetKeeping(i: number): number {
    return Math.min(Math.max(0, Math.floor(i / DIAL_QUARTERS) * DIAL_QUARTERS), this.maxOffset)
  }

  /** The furthest the face turns on: to the turn that holds the plan's last quarter. */
  get maxOffset(): number {
    return Math.max(0, Math.floor((this.#c.quarters.length - 1) / DIAL_QUARTERS) * DIAL_QUARTERS)
  }

  /** The quarters on the face: a whole turn, or what the plan has of the last. */
  get window(): { from: number; to: number } {
    return { from: this.offset, to: Math.min(this.#c.quarters.length, this.offset + DIAL_QUARTERS) }
  }

  /** The whole hours on the face, none on the hand at now or the seam. */
  get hours(): readonly DialHour[] {
    if (this.#hours) return this.#hours
    const { clock } = this.#c
    const start = this.offset === 0 ? this.#c.nowMs : this.startMs(this.offset)
    const end = this.startMs(this.offset + DIAL_QUARTERS)
    const out: DialHour[] = []
    for (let t = clock.alignDown(start, HOUR_MS) + HOUR_MS; t < end; t += HOUR_MS) {
      if (t - start >= HOUR_CLEAR_MS && end - t >= HOUR_CLEAR_MS && clock.minuteOfDay(t) % 60 === 0) {
        out.push({ angle: this.angle(t), label: clock.label(t).slice(0, 2) })
      }
    }
    this.#hours = out
    return out
  }

  // ---- Where things sit -------------------------------------------------------

  /** Radians clockwise from the top for a moment on the household clock: 12
   *  and 00 at the top, 15 and 03 on the right, 18 and 06 at the bottom. */
  angle(ms: number): number {
    const half = 12 * HOUR_MS
    const local = (((ms + this.#c.clock.offsetMs(ms)) % half) + half) % half
    return (local / half) * TURN
  }

  /** Where the middle of quarter `i` sits. */
  angleOfQuarter(i: number): number {
    return this.angle(this.startMs(i) + QUARTER_MS / 2)
  }

  /** Where the face begins and ends: at now, and on a turn after at the same place. */
  get seam(): number {
    return this.angle(this.startMs(this.offset))
  }

  /** How far round the turn from the seam `ms` sits, 0 up to 2π. */
  along(ms: number): number {
    const a = (this.angle(ms) - this.seam) % TURN
    return a < 0 ? a + TURN : a
  }

  /** How long quarter `i`'s tick is, 0 to 1: the battery's planned power
   *  against `fullW`. Null while it waits or with no plan. */
  reach(i: number): number | null {
    const q = this.#c.quarters[i]
    if (!q || q.battery === 'waits' || q.batteryW === null) return null
    return Math.min(1, Math.abs(q.batteryW) / this.#c.fullW)
  }

  /** The share of quarter `i`'s tick the home sells, 0 to 1: its outer end. */
  soldShare(i: number): number {
    const q = this.#c.quarters[i]
    if (!q || q.battery !== 'gives' || q.batteryW === null || q.batteryW >= 0) return 0
    return Math.min(1, q.soldW / -q.batteryW)
  }

  /** How deep the sun's area is in quarter `i`, 0 to 1. Null where no sun. */
  sunReach(i: number): number | null {
    const w = this.#c.quarters[i]?.sunW
    return w == null ? null : Math.min(1, w / this.#c.sunFullW)
  }

  /** The sun's spans on the face as distances round the turn from the seam,
   *  0 to 2π. A span under way at the seam starts at 0, and one that runs to
   *  the end of the face ends at 2π. */
  get sunAlong(): [number, number][] {
    const from = this.offset === 0 ? this.#c.nowMs : this.startMs(this.offset)
    const to = this.startMs(this.offset + DIAL_QUARTERS)
    return this.#c.sun.flatMap((s) => {
      const lo = Math.max(s.fromMs, from), hi = Math.min(s.toMs, to)
      if (!(lo < hi)) return []
      const a = this.along(lo)
      let b = this.along(hi)
      if (b <= a) b += TURN
      return [[a, b] as [number, number]]
    })
  }

  /** Where the rim says "TOMORROW": the half hour nearest the middle of the
   *  first run of the next day's sun on the face, between two hours and clear
   *  of the hand. Null with no such sun. */
  get sunTomorrowAngle(): number | null {
    const { from, to } = this.window
    const last = this.#c.tomorrowFrom + 96
    let first = -1
    for (let i = from; i < to; i++) {
      if (i >= this.#c.tomorrowFrom && i < last && this.sunReach(i) !== null) { first = i; break }
    }
    if (first < 0) return null
    let end = first
    while (end + 1 < to && this.sunReach(end + 1) !== null) end++
    const middle = (this.startMs(first) + this.endMs(end)) / 2
    const half = HOUR_MS / 2
    // Half past, never on the hour, where a figure stands.
    let at = this.#c.clock.alignDown(middle, HOUR_MS) + half
    if (this.startMs(this.offset + DIAL_QUARTERS) - at < HOUR_MS) at -= HOUR_MS
    return at >= this.startMs(this.offset) ? this.angle(at) : null
  }

  /** Where the hand points: now, or the start of the quarter chosen. */
  handAngle(selected: number | null): number {
    return selected === null || selected <= 0 ? this.angle(this.#c.nowMs) : this.angle(this.startMs(selected))
  }

  /**
   * The quarter under a finger `x` right of and `y` below the dial's centre,
   * counted from now. The quarter before tells which turn: a finger that
   * runs on past the face's end reads on into the quarters after it. Back
   * past now it stays on now.
   */
  indexAt(x: number, y: number, previous: number | null): number {
    let a = Math.atan2(x, -y)
    if (a < 0) a += TURN
    let along = a - this.seam
    if (along < 0) along += TURN
    let i = this.offset + Math.min(DIAL_QUARTERS - 1, Math.floor((along / TURN) * DIAL_QUARTERS))
    if (previous !== null) {
      if (i - previous > DIAL_QUARTERS / 2) i -= DIAL_QUARTERS
      if (previous - i > DIAL_QUARTERS / 2) i += DIAL_QUARTERS
    }
    return Math.min(Math.max(0, i), this.#c.quarters.length - 1)
  }

  // ---- What a finger reads ----------------------------------------------------

  /** "TOMORROW" over a time on the next day, else null. */
  day(i: number): string | null {
    return i >= this.#c.tomorrowFrom ? DIAL_WORDS.tomorrow : null
  }

  /** "TOMORROW 04:30", or "14:30". */
  when(i: number): string {
    const d = this.day(i)
    return d ? `${d} ${this.#c.times[i]}` : this.#c.times[i]!
  }

  /** "98 öre", or "—" before the price is known. */
  price(i: number): string {
    const m = this.#c.quarters[i]?.minor
    return m == null ? '—' : `${priceText(m, this.#c.currency)} ${unitFor(this.#c.currency).label}`
  }

  /** What the plan does in quarter `i`, for a screen reader:
   *  "Battery charges 3.0 kW · car charges". */
  what(i: number): string {
    const q = this.#c.quarters[i]!
    const parts: string[] = []
    if (q.batteryW === null) parts.push(SPOKEN.noPlan)
    else if (q.battery === 'stores') parts.push(`${SPOKEN.batteryStores} ${watts(q.batteryW)}`)
    else if (q.battery === 'gives' && q.soldW > 0) parts.push(`${SPOKEN.batteryGives} ${watts(q.batteryW)}, ${SPOKEN.selling} ${watts(q.soldW)}`)
    else if (q.battery === 'gives') parts.push(`${SPOKEN.batteryGives} ${watts(q.batteryW)}`)
    else parts.push(SPOKEN.batteryWaits)
    if (q.levelPct !== null) parts.push(percent(q.levelPct))
    if (q.carGoalPct !== null) parts.push(fill(SPOKEN.carGoal, percent(q.carGoalPct)))
    else if (q.car) parts.push(SPOKEN.carCharges)
    const c = this.#c.cheapest
    if (c && i >= c[0] && i <= c[1]) parts.push(SPOKEN.cheapest)
    if (q.minor === null) parts.push(SPOKEN.noPrice)
    return parts.join(' · ')
  }

  /** "PLANNED 16:51", or once old, "PLAN FROM 14:05 · OLD". */
  static planned(atMs: number, old: boolean, timeZone?: string | null): string {
    return fill(old ? DIAL_WORDS.plannedOld : DIAL_WORDS.planned, new ZoneClock(timeZone).label(atMs))
  }
}

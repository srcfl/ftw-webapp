/* What the home saved, as the box counted it, in the iPhone's words.
 *
 * Ported from the iPhone's Savings and SavingsGlance (ftw-app,
 * FTWKit/Format/Savings.swift). Every figure is the box's, from
 * GET /api/savings/daily: a day is the box's row, a week or a month the box's
 * own totals. The app adds no money up.
 *
 * The comparison is the box's `baseline_cost_ore`: the same use bought from
 * the grid with no solar and no battery. A day's saving is said only once the
 * day is over: a battery charged in the morning for the evening reads as a
 * loss until the evening comes (xorath and Fredrik, 10 Nov 2026).
 *
 * No figure carries a sign. The words say which side of zero.
 */

import { fixed, kwh } from './day'

export type SavingsPeriod = 'day' | 'week' | 'month'

export const SAVINGS_PERIODS: readonly { key: SavingsPeriod; label: string }[] = [
  { key: 'day', label: 'Day' },
  { key: 'week', label: 'Week' },
  { key: 'month', label: 'Month' },
]

/** The share of a span's time the box must have priced for its money to
 *  stand without "partial". */
export const WHOLE_COVERAGE = 0.95

/** One day's row, or a span's totals, in the box's own figures. */
export interface SavingsFigures {
  /** "2026-10-15"; empty for a span's totals. */
  day: string
  /** The box had a price for it. Without one, no money is shown. */
  priced: boolean
  savedMinor: number
  /** The bill over the time the saving compares: `compared_actual_cost_ore`
   *  (srcfl/ftw#2144). An older box sends only the whole bill. */
  actualMinor: number
  baselineMinor: number
  /** What buying cost and selling paid. The box gives these per day only. */
  boughtMinor: number | null
  soldMinor: number | null
  importWh: number
  exportWh: number
  /** The share of the time the box knew the home's use and had a price,
   *  0 to 1: the time the saving compares. */
  pricedCoverage: number
  /** The share of the time the box knew the home's use, 0 to 1. An older
   *  box that does not say counts as 1. */
  historyCoverage: number
}

export interface SavingsAnswer {
  /** Oldest first, today last. */
  days: SavingsFigures[]
  totals: SavingsFigures | null
  /** The box's zone, which names its days. */
  tz: string | null
}

/** An answer and when the box gave it. */
export interface StampedSavings {
  answer: SavingsAnswer
  asOfMs: number
}

const isPartial = (f: SavingsFigures) => f.priced && f.pricedCoverage < WHOLE_COVERAGE

/** Why a partial span is partial: the box did not know the home's use (a
 *  device that reported no power, or no record), it had no prices, or
 *  both. About 1 % of a day goes unpriced where an interval straddles a
 *  price slot, so a price gap must reach 5 % to be named. */
function partialLine(f: SavingsFigures): string {
  const share = (x: number) => `${Math.round(x * 100)}${NBSP}%`
  const home = f.historyCoverage < WHOLE_COVERAGE
  const prices = !home || f.historyCoverage - f.pricedCoverage >= 1 - WHOLE_COVERAGE
  if (home && prices) return `Home use and prices known ${share(f.pricedCoverage)} of the time.`
  if (home) return `The box knew home use for ${share(f.historyCoverage)} of the time.`
  return `The box had prices for ${share(f.pricedCoverage)} of the time.`
}

function lastIndex<T>(list: readonly T[], test: (item: T) => boolean): number {
  for (let i = list.length - 1; i >= 0; i--) if (test(list[i]!)) return i
  return -1
}

type Wire = Record<string, unknown>

function num(row: Wire, key: string): number {
  const v = row[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : 0
}

function maybe(row: Wire, key: string): number | null {
  const v = row[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function figures(row: Wire, day: string, priced: boolean): SavingsFigures {
  return {
    day,
    priced,
    savedMinor: num(row, 'saved_ore'),
    actualMinor: maybe(row, 'compared_actual_cost_ore') ?? num(row, 'actual_cost_ore'),
    baselineMinor: num(row, 'baseline_cost_ore'),
    boughtMinor: maybe(row, 'import_cost_ore'),
    soldMinor: maybe(row, 'export_revenue_ore'),
    importWh: Math.max(0, num(row, 'import_wh')),
    exportWh: Math.max(0, num(row, 'export_wh')),
    pricedCoverage: Math.min(1, Math.max(0, num(row, 'priced_coverage_pct'))),
    historyCoverage: Math.min(1, Math.max(0, maybe(row, 'history_coverage_pct') ?? 1)),
  }
}

/** The box's answer. A box with no price area answers no days at all. */
export function savingsAnswer(wire: unknown): SavingsAnswer {
  const w = (wire && typeof wire === 'object' ? wire : {}) as Wire
  const rows = Array.isArray(w['days']) ? (w['days'] as unknown[]) : []
  const days = rows
    .filter((r): r is Wire => !!r && typeof r === 'object')
    .flatMap((r) => {
      const day = typeof r['day'] === 'string' ? r['day'] : ''
      return dayParts(day) ? [figures(r, day, r['resolution'] !== 'no_prices')] : []
    })
    .sort((a, b) => a.day.localeCompare(b.day))
  const t = w['totals']
  const totals =
    days.length > 0 && t && typeof t === 'object' && !Array.isArray(t)
      ? figures(t as Wire, '', days.some((d) => d.priced))
      : null
  return { days, totals, tz: typeof w['tz'] === 'string' ? w['tz'] : null }
}

// ---- Days and zones ---------------------------------------------------------

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-10-15" as year, month and day. */
function dayParts(day: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { y, m, d } : null
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** The zone the household's days are named in: the box's, when it names a
 *  real one, else this phone's. */
export function householdZone(boxTz: string | null, phone?: string): string {
  const fallback = phone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  if (!boxTz || boxTz === 'Local') return fallback
  try {
    new Intl.DateTimeFormat('en', { timeZone: boxTz })
    return boxTz
  } catch {
    return fallback
  }
}

/** The day `ms` falls on in a zone: "2026-10-15". */
export function dayName(ms: number, zone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(ms)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

/** How many days the month so far holds, today included. */
export function monthDays(ms: number, zone: string): number {
  return dayParts(dayName(ms, zone))?.d ?? 1
}

function weekday(day: string): string {
  const p = dayParts(day)
  if (!p) return ''
  return DAY_LABELS[(new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay() + 6) % 7]!
}

function dayBefore(day: string): string | null {
  const p = dayParts(day)
  if (!p) return null
  const d = new Date(Date.UTC(p.y, p.m - 1, p.d - 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** "Tue 14 Oct". */
function dayText(day: string): string {
  const p = dayParts(day)
  return p ? `${weekday(day)} ${p.d} ${MONTH_LABELS[p.m - 1]}` : day
}

interface Phrase {
  text: string
  isToday: boolean
}

/** "today so far" for today, "yesterday", else "Tue 14 Oct". */
function when(day: string, today: string): Phrase {
  if (day === today) return { text: '', isToday: true }
  if (day === dayBefore(today)) return { text: 'yesterday', isToday: false }
  return { text: dayText(day), isToday: false }
}

/** "9–15 Oct", or "28 Sep–4 Oct" across a month's end. */
function range(first: string, last: string): Phrase {
  const a = dayParts(first)
  const b = dayParts(last)
  if (!a || !b) return { text: `${first}–${last}`, isToday: false }
  const text =
    a.m === b.m && a.y === b.y
      ? `${a.d}–${b.d} ${MONTH_LABELS[b.m - 1]}`
      : `${a.d} ${MONTH_LABELS[a.m - 1]}–${b.d} ${MONTH_LABELS[b.m - 1]}`
  return { text, isToday: false }
}

function clockIn(ms: number, zone: string): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(ms)
}

/** "AS OF 14:32", the day joining the clock when it is not today. */
function footer(stamped: StampedSavings, nowMs: number, zone: string): string {
  const day = dayName(stamped.asOfMs, zone)
  const time = clockIn(stamped.asOfMs, zone)
  return `AS OF ${day === dayName(nowMs, zone) ? time : `${weekday(day)} ${time}`}`.toUpperCase()
}

// ---- Money ------------------------------------------------------------------

const NBSP = ' '

/** Minor units as the hero and the lines write them: two decimals under a
 *  hundred, none from there, never a sign. */
export class SavingsMoney {
  readonly unit: string

  constructor(currency: string) {
    const code = currency.toUpperCase()
    this.unit = ['SEK', 'NOK', 'DKK', ''].includes(code) ? 'kr' : code === 'EUR' ? '€' : code
  }

  /** "18.40", "126" */
  figure(minor: number): string {
    const a = Math.abs(minor) / 100
    return fixed(a, a >= 100 ? 0 : 2)
  }

  /** "18.40 kr" */
  text(minor: number): string {
    return `${this.figure(minor)}${NBSP}${this.unit}`
  }

  /** The scale's ends: "20 kr", "0.50 kr". */
  axis(minor: number): string {
    const a = Math.abs(minor) / 100
    return `${fixed(a, a >= 1 || a === 0 ? 0 : 2)} ${this.unit}`
  }
}

// ---- What the screen says ---------------------------------------------------

/** What the hero and the two lines say, for a period or one day. */
export interface SavingsReading {
  /** "18.40", or "—" when the box has no money to say. */
  figure: string
  unit: string
  /** "Saved yesterday", "Cost more 9–15 Oct". */
  word: string
  /** "PARTIAL" when the box had prices for less than 95 % of the time. */
  kicker: string | null
  /** The figure is the box's money, not a dash. */
  known: boolean
  /** Two at most. */
  lines: string[]
}

export interface SavingsChart {
  /** Saved per day, minor units; null when the box had no price, and for
   *  today, which has no bar until it is over. */
  values: (number | null)[]
  today: number | null
  partial: number[]
  /** The Day view's day, in full ink among the week. */
  focus: number | null
  lower: number
  upper: number
  /** "TUE 14 OCT  18.40 KR", one per day. */
  tags: string[]
  labels: { index: number; text: string; first: boolean }[]
  /** The top of the scale, and the bottom when a day cost more. */
  top: string
  bottom: string | null
  /** The hero and the lines for each day under a finger. */
  readings: SavingsReading[]
}

export interface SavingsGlance {
  period: SavingsPeriod
  reading: SavingsReading
  chart: SavingsChart
  /** "AS OF 14:32". */
  footer: string
  /** Nothing from the box yet: the shape of the screen, held. */
  placeholder: boolean
}

const EMPTY_CHART: SavingsChart = {
  values: [],
  today: null,
  partial: [],
  focus: null,
  lower: 0,
  upper: 100,
  tags: [],
  labels: [],
  top: '',
  bottom: null,
  readings: [],
}

const COUNTING = "Your box counts the day's saving once the day is over."

function counting(money: SavingsMoney): SavingsReading {
  return { figure: '—', unit: money.unit, word: 'Today', kicker: null, known: false, lines: [COUNTING] }
}

function savedWord(p: Phrase): string {
  return p.isToday ? 'Saved today so far' : `Saved ${p.text}`
}

/** What the hero and the lines say for one row or one span's totals. */
function reading(f: SavingsFigures, at: Phrase, money: SavingsMoney): SavingsReading {
  if (!f.priced) {
    return {
      figure: '—',
      unit: money.unit,
      word: savedWord(at),
      kicker: null,
      known: false,
      lines: ['The box had no prices then, so it counts no money.'],
    }
  }
  const more = f.savedMinor < 0 && money.figure(f.savedMinor) !== money.figure(0)
  const word = more ? (at.isToday ? 'Cost more today so far' : `Cost more ${at.text}`) : savedWord(at)
  const earned = f.actualMinor < 0 && money.figure(f.actualMinor) !== money.figure(0)
  const lines = [
    `${earned ? 'Earned' : 'Cost'} ${money.text(f.actualMinor)} · with no solar or battery ${money.text(f.baselineMinor)}`,
  ]
  if (isPartial(f)) {
    lines.push(partialLine(f))
  } else if (f.boughtMinor !== null && f.soldMinor !== null) {
    lines.push(`Bought for ${money.text(f.boughtMinor)}, sold for ${money.text(f.soldMinor)}`)
  } else {
    lines.push(`Bought ${kwh(f.importWh)}, sold ${kwh(f.exportWh)}`)
  }
  return {
    figure: money.figure(f.savedMinor),
    unit: money.unit,
    word,
    kicker: isPartial(f) ? 'PARTIAL' : null,
    known: true,
    lines,
  }
}

/** The smallest of 1, 1.5, 2, 3, 5 or 7.5 times a power of ten at or above x. */
function nice(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0
  const e = 10 ** Math.floor(Math.log10(x))
  // 0.9999 keeps 300 from becoming 500 through rounding in log10.
  return ([1, 1.5, 2, 3, 5, 7.5, 10].find((s) => s * e >= x * 0.9999) ?? 10) * e
}

/** A scale with room over the highest bar and under the lowest. */
function domainOf(low: number, high: number, floor: number): { lower: number; upper: number } {
  const least = nice(floor)
  const side = (peak: number) => (peak > 0 ? Math.max(nice(peak * 1.1), least) : 0)
  let top = side(Math.max(0, high))
  const bottom = side(Math.max(0, -low))
  if (top === 0 && bottom === 0) top = least
  return { lower: bottom === 0 ? 0 : -bottom, upper: top }
}

function chartOf(days: SavingsFigures[], focus: number | null, today: string, money: SavingsMoney): SavingsChart {
  const values = days.map((d) => (d.priced && d.day !== today ? d.savedMinor : null))
  const known = values.filter((v): v is number => v !== null)
  const { lower, upper } = domainOf(Math.min(0, ...known), Math.max(0, ...known), 100)
  const todayIndex = lastIndex(days, (d) => d.day === today)

  const tags = days.map((d) => {
    if (d.day === today) return 'TODAY'
    const name = dayText(d.day)
    if (!d.priced) return `${name}  NO PRICES`.toUpperCase()
    return `${name}  ${money.text(d.savedMinor)}${isPartial(d) ? ' · PARTIAL' : ''}`.toUpperCase()
  })
  const readings = days.map((d) => (d.day === today ? counting(money) : reading(d, when(d.day, today), money)))

  // A week names each day; a month names the first of each week.
  const labels: SavingsChart['labels'] = []
  days.forEach((d, index) => {
    const p = dayParts(d.day)
    if (!p) return
    if (d.day === today) labels.push({ index, text: 'TODAY', first: true })
    else if (days.length <= 7) labels.push({ index, text: weekday(d.day).toUpperCase(), first: false })
    else if ((p.d - 1) % 7 === 0) labels.push({ index, text: String(p.d), first: false })
  })

  return {
    values,
    today: todayIndex < 0 ? null : todayIndex,
    partial: days.flatMap((d, i) => (isPartial(d) ? [i] : [])),
    focus,
    lower,
    upper,
    tags,
    labels,
    top: money.axis(upper),
    bottom: lower < 0 ? money.axis(lower) : null,
    readings,
  }
}

/** The shape of the screen before the box has said anything, or what
 *  happens now when it could not. */
function waiting(period: SavingsPeriod, problem: string | null, money: SavingsMoney): SavingsGlance {
  if (problem) {
    const reading = { figure: '—', unit: money.unit, word: 'Savings', kicker: null, known: false, lines: [problem] }
    return { period, reading, chart: EMPTY_CHART, footer: '', placeholder: false }
  }
  const reading = {
    figure: money.figure(1_840),
    unit: money.unit,
    word: 'Saved yesterday',
    kicker: null,
    known: false,
    lines: ['Reading the savings from your box…'],
  }
  return { period, reading, chart: EMPTY_CHART, footer: '', placeholder: true }
}

/** The period from the answer that holds it: the day and the week from the
 *  last seven days, the month from the month so far. */
export function savingsGlance(
  period: SavingsPeriod,
  stamped: StampedSavings | null,
  problem: string | null,
  nowMs: number,
  currency: string,
  phoneZone?: string
): SavingsGlance {
  const money = new SavingsMoney(currency)
  if (!stamped) return waiting(period, problem, money)
  const a = stamped.answer
  const zone = householdZone(a.tz, phoneZone)
  const today = dayName(nowMs, zone)
  const foot = footer(stamped, nowMs, zone)
  const last = a.days[a.days.length - 1]
  if (!last) {
    const reading = {
      figure: '—',
      unit: money.unit,
      word: 'Savings',
      kicker: null,
      known: false,
      lines: ['Your box counts savings once it knows your price area.'],
    }
    return { period, reading, chart: EMPTY_CHART, footer: foot, placeholder: false }
  }

  const closedAt = lastIndex(a.days, (d) => d.day !== today)
  const closed = closedAt < 0 ? null : closedAt
  const chart = chartOf(a.days, period === 'day' ? closed : null, today, money)
  let shown: SavingsReading
  if (period === 'day') {
    shown = closed === null ? counting(money) : reading(a.days[closed]!, when(a.days[closed]!.day, today), money)
  } else {
    const first = a.days[0]!.day
    const span = first === last.day ? when(last.day, today) : range(first, last.day)
    shown = a.totals
      ? reading(a.totals, span, money)
      : { figure: '—', unit: money.unit, word: savedWord(span), kicker: null, known: false, lines: [] }
  }
  return { period, reading: shown, chart, footer: foot, placeholder: false }
}

/* The car page's words: where the level comes from and how old it is, what
 * the charger does, the goal, whether the car makes it, and the plan's
 * charging ahead. The iPhone's EVText, CarText and PlanText.car, in the
 * shorter words of 22 Nov 2026.
 *
 * Two kinds of box. One that lists `der.car` keeps each car's level and goal
 * apart from the charger (docs/cars.md in srcfl/ftw); the car comes from
 * `GET /api/cars`. Any other box treats the charger as its car, as before.
 * Either way no sentence claims what the box has not said.
 */

import { evSessionSentence, isPaused, manualStatusSentence, type Loadpoint } from './ev'
import { goalWords } from './car-row'
import { formatPower } from './power'
import { ZoneClock } from './zone-clock'
import { percent } from '$lib/state/status-line'

export type Schedule = NonNullable<Loadpoint['schedule']>

/** One stretch the plan charges the car in. */
export interface Window {
  fromMs: number
  toMs: number
  peakW: number | null
  energyWh?: number
}

const DAY_MS = 86_400_000
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "7.2 kW". */
export function power(watts: number): string {
  const p = formatPower(watts)
  return `${p.text} ${p.unit}`
}

/** "14 kWh", one decimal below ten. */
export function energy(wh: number): string {
  const kwh = Math.max(0, wh) / 1000
  return `${kwh >= 10 ? String(Math.round(kwh)) : kwh.toFixed(1)} kWh`
}

// ---------- the household clock ----------

/** Days since 1970 on the clock's calendar, and the ISO weekday (Monday 0). */
function dayOf(clock: ZoneClock, ms: number): { day: number; iso: number } {
  const day = clock.wall(ms).day
  return { day, iso: (((day + 3) % 7) + 7) % 7 }
}

/** That wall time on that day, as an instant. */
function wallMs(clock: ZoneClock, day: number, minute: number): number {
  const wall = day * DAY_MS + minute * 60_000
  let t = wall - clock.offsetMs(wall)
  t = wall - clock.offsetMs(t)
  return t
}

/** The ready time on the household clock: the box's own, or its UTC minute read today. */
export function goalClock(s: Schedule, nowMs: number, zone?: string): number {
  if (s.timeOfDayMin != null) return s.timeOfDayMin
  const clock = new ZoneClock(zone)
  const d = new Date(nowMs)
  d.setUTCHours(Math.floor(s.timeOfDayMinUtc / 60), s.timeOfDayMinUtc % 60, 0, 0)
  return clock.minuteOfDay(d.getTime())
}

/** The next time the household clock shows the ready time on an allowed day, after now: Core's NextDeadlineUTC. */
export function nextDeadlineMs(s: Schedule, nowMs: number, zone?: string): number {
  const clock = new ZoneClock(zone)
  const minute = goalClock(s, nowMs, zone)
  const today = dayOf(clock, nowMs).day
  for (let i = 0; i < 15; i++) {
    const iso = (((today + i + 3) % 7) + 7) % 7
    if (s.days !== 0 && (s.days & (1 << iso)) === 0) continue
    const t = wallMs(clock, today + i, minute)
    if (t > nowMs) return t
  }
  return nowMs
}

/** "today 07:00", "tomorrow 07:00", "Tue 07:00", else "12 Oct 07:00". */
export function dayAndTime(ms: number, nowMs: number, zone?: string): string {
  const clock = new ZoneClock(zone)
  const at = dayOf(clock, ms)
  const days = at.day - dayOf(clock, nowMs).day
  const time = clock.label(ms)
  if (days <= 0) return `today ${time}`
  if (days === 1) return `tomorrow ${time}`
  if (days < 7) return `${DAY_LABELS[at.iso]} ${time}`
  const date = new Date(at.day * DAY_MS)
  return `${date.getUTCDate()} ${MONTH_LABELS[date.getUTCMonth()]} ${time}`
}

/** "80 % by 07:00 on weekdays", or the car's own limit. */
export function goalLine(s: Schedule): string {
  const words = goalWords(s)
  return s.finishAtVehicleLimit ? `Charge to the car's limit ${words.slice(words.indexOf(' by ') + 1)}` : words
}

/** The level the goal marks on the ring: none for the car's own limit, which FTW does not know as a number. */
export function goalPct(s: Schedule | null): number | null {
  if (!s || s.finishAtVehicleLimit || s.socPct === null) return null
  return Math.min(100, Math.max(0, s.socPct))
}

/** The goal VISION names, offered when there is none. */
export const SUGGESTED_GOAL = { socPct: 80, clock: 7 * 60, days: 0b0011111 } as const

export const NO_GOAL = 'No goal yet. Without one, FTW only charges from spare solar.'

// ---------- the level ----------

export type Origin = 'car' | 'carEarlier' | 'you' | 'estimated' | 'assumed' | 'unconfirmed'

export interface Level {
  pct: number
  origin: Origin
  /** When the car reported it, or when it was set. */
  atMs: number | null
  /** What was set here, once the estimate has moved on from it. */
  setPct: number | null
}

/** A level set from this phone, kept while the car stays plugged in. */
export interface LevelSet {
  pct: number
  atMs: number
}

/** Core plans from a car's report for five minutes (VehicleMaxAge). */
export const CAR_LEVEL_MAX_AGE_MS = 5 * 60_000

/** What the box assumes at plug-in when nothing is known. */
export const ASSUMED_PCT = 20

/** The chips, and a step of five from wherever the level stands. */
export const LEVEL_PRESETS = [20, 40, 60, 80] as const

export function stepped(pct: number, up: boolean): number {
  const next = up ? Math.floor(pct / 5) * 5 + 5 : Math.ceil(pct / 5) * 5 - 5
  return Math.min(100, Math.max(0, next))
}

/** A charger's level and where it comes from. Null with nothing plugged in: the box takes no level then. */
export function chargerLevel(lp: Loadpoint, answeredAtMs: number, nowMs: number, set: LevelSet | null = null): Level | null {
  if (!lp.pluggedIn) return null
  let car: { pct: number; atMs: number } | null = null
  if (lp.vehicleSocPct !== undefined) {
    car = { pct: lp.vehicleSocPct, atMs: answeredAtMs - Math.max(0, lp.vehicleSocAgeS ?? 0) * 1000 }
  } else if (lp.socSource === 'vehicle' && lp.socPct !== null) {
    const age = lp.vehicleSocAgeS
    car = { pct: lp.socPct, atMs: age !== undefined && age >= 0 ? answeredAtMs - age * 1000 : answeredAtMs }
  }
  if (car && (!set || set.atMs <= car.atMs)) {
    const old = lp.vehicleStale === true || nowMs - car.atMs > CAR_LEVEL_MAX_AGE_MS
    return { pct: car.pct, origin: old ? 'carEarlier' : 'car', atMs: car.atMs, setPct: null }
  }
  switch (lp.socSource) {
    case 'assumed':
      return { pct: lp.socPct ?? ASSUMED_PCT, origin: 'assumed', atMs: null, setPct: null }
    case 'completed':
      return lp.socPct === null ? null : { pct: lp.socPct, origin: 'unconfirmed', atMs: null, setPct: null }
    default:
      if (set) {
        const pct = lp.socPct ?? set.pct
        return { pct, origin: 'you', atMs: set.atMs, setPct: Math.abs(pct - set.pct) >= 1 ? set.pct : null }
      }
      return lp.socPct === null ? null : { pct: lp.socPct, origin: 'estimated', atMs: null, setPct: null }
  }
}

/** The sentence about the level: who said it, and when if it matters. */
export function levelOrigin(l: Level, zone?: string): string {
  const at = l.atMs === null ? '—' : new ZoneClock(zone).label(l.atMs)
  switch (l.origin) {
    case 'car': return 'From the car'
    case 'carEarlier': return `From the car, last reported ${at}`
    case 'you': return l.setPct !== null ? `Set to ${percent(l.setPct)} at ${at}, plus what has charged since.` : `You set ${percent(l.pct)} at ${at}`
    case 'estimated': return "FTW's estimate from energy delivered"
    case 'assumed': return `FTW assumes ${percent(l.pct)}.`
    case 'unconfirmed': return 'The car stopped charging. Its level is not confirmed.'
  }
}

/** "2 min ago", in minutes, never seconds. */
function age(ms: number): string {
  const m = Math.floor(Math.max(0, ms) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`
}

/** Under the ring: where the level comes from, and how old it is. */
export function ringOrigin(l: Level, nowMs: number, zone?: string): string {
  switch (l.origin) {
    case 'car': return l.atMs === null ? 'from the car' : `from the car · ${age(nowMs - l.atMs)}`
    case 'carEarlier': return `reported ${l.atMs === null ? '—' : new ZoneClock(zone).label(l.atMs)}`
    case 'you': return l.atMs === null ? 'you set' : `you set · ${age(nowMs - l.atMs)}`
    case 'estimated': return 'estimated'
    case 'assumed': return 'assumed at plug-in'
    case 'unconfirmed': return 'not confirmed'
  }
}

/** A level FTW works out rather than one somebody said. */
export function isGuess(l: Level): boolean {
  return l.origin === 'estimated' || l.origin === 'assumed' || l.origin === 'unconfirmed' || l.setPct !== null
}

/** "72 %", or "≈ 22 %" for an estimate. */
export function levelFigure(l: Level): string {
  return (isGuess(l) ? '≈ ' : '') + percent(l.pct)
}

// ---------- a car the box keeps (der.car) ----------

export interface CarGoal {
  targetPermille: number
  /** Minutes after midnight in the box's time zone. */
  readyByMin: number
  /** ISO weekday mask, Monday in bit 0. 0 is once, 127 every day. */
  days: number
  finishAtLimit: boolean
}

export interface Car {
  id: string
  name: string
  make: string
  capacityWh: number
  socPermille: number | null
  /** vehicle, manual or assumed. */
  socSource: string
  socAgeS: number | null
  energySinceWh: number
  socEstimate: boolean
  chargeLimitPermille: number | null
  goal: CarGoal | null
  surplusOnly: boolean
  /** The vehicle drivers on this box that report the car's level. A viewer's list is empty. */
  sources: string[]
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** One car off `GET /api/cars`, which spells the registry's names in snake_case. */
export function toCar(w: unknown): Car | null {
  if (!w || typeof w !== 'object') return null
  const c = w as Record<string, unknown>
  const id = str(c['id'])
  if (!id) return null
  const g = c['goal'] && typeof c['goal'] === 'object' ? (c['goal'] as Record<string, unknown>) : null
  const target = num(g?.['target_permille'])
  const ready = num(g?.['ready_by_min'])
  return {
    id,
    name: str(c['name']),
    make: str(c['make']),
    capacityWh: num(c['capacity_wh']) ?? 0,
    socPermille: num(c['soc_permille']),
    socSource: str(c['soc_source']),
    socAgeS: num(c['soc_age_s']),
    energySinceWh: num(c['energy_since_wh']) ?? 0,
    socEstimate: c['soc_estimate'] === true,
    chargeLimitPermille: num(c['charge_limit_permille']),
    goal: g && target !== null && ready !== null
      ? { targetPermille: target, readyByMin: ready, days: (num(g['days']) ?? 0) & 0x7f, finishAtLimit: g['finish_at_limit'] === true }
      : null,
    surplusOnly: c['surplus_only'] === true,
    sources: Array.isArray(c['sources']) ? c['sources'].filter((x): x is string => typeof x === 'string' && x !== '') : [],
  }
}

/** The owner's name for it, else the maker's, else "Car". */
export function carName(c: Car): string {
  return c.name.trim() || c.make || 'Car'
}

/** A battery's size as Core takes it: 1 to 300 kWh, so a small plug-in hybrid fits as well as a large truck. */
export const CAR_KWH_MIN = 1
export const CAR_KWH_MAX = 300

/** A car's level, dated on this phone's clock from when the box answered. */
export function carLevel(c: Car, answeredAtMs: number, nowMs: number): Level | null {
  if (c.socPermille === null) return null
  const pct = Math.round(c.socPermille / 10)
  const source = c.socSource === 'vehicle' || c.socSource === 'manual' ? c.socSource : 'assumed'
  const atMs = source === 'assumed' || c.socAgeS === null ? null : answeredAtMs - c.socAgeS * 1000
  if (source === 'assumed') return { pct, origin: 'assumed', atMs: null, setPct: null }
  if (c.socEstimate) return { pct, origin: 'estimated', atMs, setPct: null }
  if (source === 'manual') return { pct, origin: 'you', atMs, setPct: null }
  const old = atMs !== null && nowMs - atMs > CAR_LEVEL_MAX_AGE_MS
  return { pct, origin: old ? 'carEarlier' : 'car', atMs, setPct: null }
}

/** Under a car's ring: "from the car · 9 min ago", "from the car 16:31 + 6 kWh", "set by hand · 20 min ago". */
export function carOrigin(c: Car, l: Level, nowMs: number, zone?: string): string {
  if (l.origin === 'assumed') return 'assumed at plug-in'
  const from = c.socSource === 'vehicle' ? 'from the car' : 'set by hand'
  if (l.atMs === null) return from
  if (c.socEstimate && c.energySinceWh >= 50) {
    const clock = new ZoneClock(zone)
    const days = dayOf(clock, nowMs).day - dayOf(clock, l.atMs).day
    const when = days <= 0 ? clock.label(l.atMs) : days === 1 ? `yesterday ${clock.label(l.atMs)}` : dayAndTime(l.atMs, nowMs, zone)
    return `${from} ${when} + ${energy(c.energySinceWh)}`
  }
  return `${from} · ${age(nowMs - l.atMs)}`
}

/** "The car stops at 70 %, under its goal.": said only where the car's own limit keeps FTW from the goal. */
export function carLimit(c: Car, goal: number | null): string | null {
  if (c.chargeLimitPermille === null || goal === null) return null
  const pct = Math.round(c.chargeLimitPermille / 10)
  return pct < goal ? `The car stops at ${percent(pct)}, under its goal.` : null
}

/** The car's goal as a charger's schedule, on the household clock. */
export function carSchedule(g: CarGoal): Schedule {
  return {
    socPct: Math.round(g.targetPermille / 10),
    timeOfDayMin: g.readyByMin,
    timeOfDayMinUtc: 0,
    recurring: g.days !== 0,
    days: (g.days & 0x7f) === 0x7f ? 0 : g.days & 0x7f,
    ...(g.finishAtLimit ? { finishAtVehicleLimit: true } : {}),
  }
}

/** A goal's days on the wire: 0 once, 127 every day, else the mask. */
export function goalDays(recurring: boolean, days: number): number {
  if (!recurring) return 0
  const m = days & 0x7f
  return m === 0 ? 0x7f : m
}

/** When a car on no charger is ready: "Plug it in, and it is charged by tomorrow 08:00." */
export function unpluggedLine(s: Schedule | null, levelPct: number | null, nowMs: number, zone?: string): string | null {
  if (!s) return null
  const goal = goalPct(s)
  if (goal !== null && levelPct !== null && levelPct >= goal) return 'It has reached its goal.'
  return `Plug it in, and it is charged by ${dayAndTime(nextDeadlineMs(s, nowMs, zone), nowMs, zone)}.`
}

// ---------- what the charger does ----------

/** Charge now, in the box's account. A hold the box keeps because it could not confirm the charger is neither. */
export function isHolding(lp: Loadpoint): boolean {
  return lp.manualActive && !lp.manualRestoreUnconfirmed && !isPaused(lp)
}

/** The hold, in a few words. Load balancing that holds the start says so, in Core's words. */
export function holdStatus(lp: Loadpoint): string {
  if (isPaused(lp)) {
    return lp.manual?.state === 'pausing' || (lp.manual?.state === 'stalled' && lp.powerW >= 100)
      ? 'Pause sent. Waiting for the charger to stop.'
      : 'Paused by you'
  }
  if (lp.powerW >= 100) return `Charging now at ${power(lp.powerW)}`
  const state = lp.manual?.state
  if (num(lp.manual?.load_balancer_a) !== null && (state === 'accepted' || state === 'not_drawing')) return manualStatusSentence(lp)
  switch (state) {
    case 'unavailable': return 'Charger status is out of date.'
    case 'accepted': case 'charging': return 'The charger is starting…'
    case 'not_drawing': return "The car is not taking power. Check the car's charge limit."
    case 'stalled': return 'The charger has not responded. Check the charger.'
    case 'limited':
      switch (lp.manual?.limit_reason) {
        case 'charger_limit': return 'The charger limits the current.'
        case 'site_meter_stale': return 'Paused for safety: the electricity meter is not reporting.'
        case 'fuse_cooldown': return 'Paused by the main fuse. It resumes on its own.'
        default: return 'The main fuse limits charging right now.'
      }
    default: return 'Charge now sent to the charger'
  }
}

/** What the charger is doing, in a few words. Power leads when there is any. */
export function chargerStatus(lp: Loadpoint, windows: readonly Window[], zone?: string): string {
  if (lp.manualRestoreUnconfirmed) return 'Charging waits for a choice. FTW could not confirm the charger.'
  if (lp.charger && lp.charger.available !== true) return lp.charger.known ? 'Charger status is out of date.' : "Waiting for the charger's first report."
  if (!lp.pluggedIn) return 'Not plugged in'
  if (lp.manualActive) return holdStatus(lp)
  if (lp.powerW >= 100) return `Charging at ${power(lp.powerW)}`
  if (lp.chargingDeclined) return 'The car stopped asking for power.'
  if (lp.commandedKnown && lp.commandedReason === 'site_meter_stale') return 'Paused for safety: the electricity meter is not reporting.'
  if (lp.commandedKnown && lp.commandedW === 0 && ['fuse_cooldown', 'fuse_limit'].includes(lp.commandedReason ?? '')) return 'Paused by the main fuse. It resumes on its own.'
  const first = windows[0]?.fromMs ?? lp.planStartMs ?? 0
  if (!lp.planPending && !lp.planOutdated && first > 0) return `Plugged in · charges at ${new ZoneClock(zone).label(first)}`
  return 'Plugged in, not charging now'
}

/** "3.0 kWh this session". */
export const sessionLine = evSessionSentence

// ---------- will the car be ready? ----------

export type Readiness =
  | { kind: 'reached' }
  | { kind: 'onTrack'; targetPct: number; byMs: number }
  | { kind: 'short'; reachPct: number; targetPct: number; byMs: number }

/** Within this much of the goal the plan counts as making it: rounding inside the plan, not a missed morning. */
function onTrackWh(capacityWh: number): number {
  return Math.max(300, capacityWh * 0.005)
}

/**
 * Whether the car reaches its goal, from the plan's own shortfall for it.
 * Null when the box has not said: no goal, a hold that sets the plan aside,
 * a plan being remade, or no shortfall read yet.
 */
export function readiness(lp: Loadpoint, s: Schedule | null, level: Level | null, shortfallWh: number | null | undefined, nowMs: number, zone?: string): Readiness | null {
  if (!lp.pluggedIn || !s || lp.manualActive || lp.planPending || lp.planOutdated) return null
  if (lp.goalComplete) return { kind: 'reached' }
  if (typeof shortfallWh !== 'number' || !Number.isFinite(shortfallWh)) return null
  const target = s.finishAtVehicleLimit ? 100 : (s.socPct ?? 100)
  const by = lp.targetTimeMs !== undefined && lp.targetTimeMs > nowMs ? lp.targetTimeMs : nextDeadlineMs(s, nowMs, zone)
  if (level && level.pct >= target) return { kind: 'reached' }
  const capacity = lp.vehicleCapacityWh != null && lp.vehicleCapacityWh > 0 ? lp.vehicleCapacityWh : 60_000
  if (shortfallWh <= onTrackWh(capacity)) return { kind: 'onTrack', targetPct: target, byMs: by }
  const reach = Math.max(level?.pct ?? 0, Math.floor(target - (shortfallWh / capacity) * 100))
  return { kind: 'short', reachPct: reach, targetPct: target, byMs: by }
}

export function readinessText(r: Readiness, level: Level | null, nowMs: number, zone?: string): string {
  if (r.kind === 'reached') return 'Goal reached.'
  const by = dayAndTime(r.byMs, nowMs, zone)
  const main = r.kind === 'onTrack'
    ? `On track: ${percent(r.targetPct)} by ${by}.`
    : `Will not make it: about ${percent(r.reachPct)} by ${by}, not ${percent(r.targetPct)}.`
  return level && (level.origin === 'assumed' || level.origin === 'unconfirmed')
    ? `${main} Counted from FTW's guess of ${percent(level.pct)}.`
    : main
}

// ---------- the plan's charging ahead ----------

/** How far ahead the plan's line looks. */
export const AHEAD_MS = 12 * 3_600_000

/** When the car charges in the hours ahead, and how much in all. */
export function planLine(windows: readonly Window[], nowMs: number, zone?: string): string {
  const ahead = windows.filter((w) => w.toMs > nowMs && w.fromMs < nowMs + AHEAD_MS).sort((a, b) => a.fromMs - b.fromMs)
  const first = ahead[0]
  const last = ahead.at(-1)
  if (!first || !last) return 'No charging planned in the next 12 hours.'
  const wh = ahead.reduce((sum, w) => sum + (w.energyWh ?? ((w.peakW ?? 0) * (w.toMs - w.fromMs)) / 3_600_000), 0)
  const clock = new ZoneClock(zone)
  return `Charges ${clock.label(Math.max(nowMs, first.fromMs))}–${clock.label(last.toMs)}, ${energy(wh)} in all.`
}

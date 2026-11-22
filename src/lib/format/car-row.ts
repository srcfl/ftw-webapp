/* The car under Now's ring, as the iPhone's NowCarRow says it: the goal on
 * the first line, the level and where it comes from on the second.
 *
 *   Car · 80 % by 07:00 on weekdays
 *   ≈ 20 % · assumed at plug-in
 *
 * The charger's car, from /api/loadpoints. A level FTW assumes or estimates
 * says so with ≈ and in a quieter ink; it is never the car's own reading.
 */

import { isPaused, type Loadpoint } from './ev'
import { clock, percent } from '$lib/state/status-line'

export interface CarRowLine {
  title: string
  detail: string
  /** The level is FTW's assumption or estimate, not the car's. */
  guessed: boolean
  plugged: boolean
  /** The charger the row opens. */
  loadpointId: string
}

/** Where FTW starts when nobody has told it the car's level. */
const ASSUMED_PCT = 20

/** "every day", "on weekdays", "on Mon, Wed", "once". */
export function dayPhrase(mask: number, recurring: boolean): string {
  if (!recurring) return 'once'
  const m = mask & 0x7f
  if (m === 0 || m === 0x7f) return 'every day'
  if (m === 0b0011111) return 'on weekdays'
  if (m === 0b1100000) return 'on weekends'
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  return `on ${names.filter((_, i) => m & (1 << i)).join(', ')}`
}

/** "80 % by 07:00 on weekdays", on the household clock. */
export function goalWords(s: NonNullable<Loadpoint['schedule']>, at: Date = new Date()): string {
  // The household clock when the box sends it; an older box sends only the
  // UTC minute, read on this phone's clock.
  const time = s.timeOfDayMin != null
    ? `${String(Math.floor(s.timeOfDayMin / 60)).padStart(2, '0')}:${String(s.timeOfDayMin % 60).padStart(2, '0')}`
    : clock(new Date(at).setUTCHours(Math.floor(s.timeOfDayMinUtc / 60), s.timeOfDayMinUtc % 60, 0, 0))
  return `${percent(s.socPct ?? 0)} by ${time} ${dayPhrase(s.days, s.recurring)}`
}

/** The car's level and where it comes from; null while unknown. */
export function carLevel(lp: Loadpoint): { pct: number; from: string; guessed: boolean } | null {
  if (!lp.pluggedIn) return null
  switch (lp.socSource) {
    case 'vehicle':
      return lp.socPct === null ? null : { pct: lp.socPct, from: 'from the car', guessed: false }
    case 'assumed':
      return { pct: lp.socPct ?? ASSUMED_PCT, from: 'assumed at plug-in', guessed: true }
    case 'completed':
      return lp.socPct === null ? null : { pct: lp.socPct, from: 'not confirmed', guessed: true }
    default:
      return lp.socPct === null ? null : { pct: lp.socPct, from: 'estimated', guessed: true }
  }
}

/** The row for the charger with a car in it, else the first; null with no charger. */
export function carRowLine(points: readonly Loadpoint[], at: Date = new Date()): CarRowLine | null {
  const lp = points.find((p) => p.pluggedIn) ?? points[0]
  if (!lp) return null
  const level = carLevel(lp)
  return {
    title: `Car · ${lp.schedule ? goalWords(lp.schedule, at) : 'No goal'}`,
    detail: level
      ? `${level.guessed ? '≈ ' : ''}${percent(level.pct)} · ${level.from}`
      : lp.pluggedIn ? 'Level unknown' : 'Not plugged in',
    guessed: level?.guessed ?? false,
    plugged: lp.pluggedIn,
    loadpointId: lp.id,
  }
}

/** What the car's long-press menu offers: only what would change something. */
export function carActions(lp: Loadpoint | undefined): { chargeNow: boolean; pause: boolean; backToPlan: boolean } | null {
  if (!lp?.pluggedIn) return null
  const paused = isPaused(lp)
  const holding = lp.manualActive && !lp.manualRestoreUnconfirmed && !paused
  return {
    chargeNow: !holding,
    pause: !paused,
    backToPlan: holding || paused || lp.manualRestoreUnconfirmed === true,
  }
}

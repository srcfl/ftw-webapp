/* A window of time a chart draws, independent of the data that arrives in it.
 *
 * The iPhone's `TimelineWindow` and `TimelineLabel.window`: the window the
 * price view moves with a finger, and a node's timeline pans and zooms. Today runs midnight to midnight on the
 * household's clock and rolls at midnight. A window moved by a finger
 * follows now while now is in it, and holds still once now has left it, so
 * yesterday stays yesterday. A finger keeps its time through a move.
 */

import { ZoneClock } from './zone-clock'

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** Two days back, and a day and a little ahead: the reach a finger has. */
export const HISTORY_MS = 48 * HOUR_MS
export const AHEAD_MS = 30 * HOUR_MS
export const MIN_SPAN_MS = 5 * 60_000
export const MAX_SPAN_MS = HISTORY_MS + AHEAD_MS

export interface TimelineWindow {
  fromMs: number
  toMs: number
  /** Today's window, as a view opens: it rolls at midnight. */
  isToday: boolean
  /** Where now sits while the window follows it; null once now has left. */
  nowFraction: number | null
}

const clampSpan = (span: number) => Math.min(Math.max(span, MIN_SPAN_MS), MAX_SPAN_MS)

/** The midnight that starts the day `ms` falls in, on `clock`, also on a day
 *  the clock turns. */
export function startOfDay(ms: number, clock: ZoneClock): number {
  let start = clock.alignDown(ms, DAY_MS)
  const h = clock.wall(start).hour
  if (h === 23) start += HOUR_MS
  else if (h === 1) start -= HOUR_MS
  return start
}

/** The whole day `ms` falls in, midnight to midnight. It is today's window
 *  when that day holds now; a day behind stays where it is. */
export function dayWindow(ms: number, nowMs: number, clock: ZoneClock): TimelineWindow {
  const fromMs = startOfDay(ms, clock)
  const toMs = startOfDay(fromMs + 36 * HOUR_MS, clock)
  return { fromMs, toMs, isToday: fromMs <= nowMs && nowMs < toMs, nowFraction: null }
}

export function todayWindow(nowMs: number, clock: ZoneClock): TimelineWindow {
  return dayWindow(nowMs, nowMs, clock)
}

/** The window a chart already draws, as one that can be moved: a finger that
 *  lands on it takes it from exactly where it was drawn. */
export function drawnWindow(fromMs: number, toMs: number, nowMs: number): TimelineWindow {
  const span = clampSpan(toMs - fromMs)
  const f = (nowMs - fromMs) / span
  return { fromMs, toMs: fromMs + span, isToday: false, nowFraction: f < 0 || f > 1 ? null : f }
}

/** The window carried along with now: today rolls at midnight, a window with
 *  now in it keeps now where it was. */
export function following(w: TimelineWindow, nowMs: number, clock: ZoneClock): TimelineWindow {
  if (w.isToday) {
    const next = todayWindow(nowMs, clock)
    return next.fromMs === w.fromMs ? w : next
  }
  if (w.nowFraction === null) return w
  const span = w.toMs - w.fromMs
  const fromMs = nowMs - w.nowFraction * span
  return { ...w, fromMs, toMs: fromMs + span }
}

/** The time at `fraction` across the window. */
export function timeAt(w: TimelineWindow, fraction: number): number {
  return w.fromMs + Math.min(Math.max(fraction, 0), 1) * (w.toMs - w.fromMs)
}

/**
 * The window a finger made from the one saved when it came down: the time
 * at `anchor` across it moves to `destination`. Absolute from that window,
 * never a sum of steps, and never past the reach a finger has.
 */
export function moved(w: TimelineWindow, anchor: number, destination: number, nowMs: number): TimelineWindow {
  return transformed(w, anchor, destination, 1, nowMs)
}

/**
 * The same, with two fingers or a wheel: moved and zoomed around the
 * fingers' centroid, `magnification` times closer, from 5 minutes to the
 * whole reach. The time under the centroid stays under it.
 */
export function transformed(w: TimelineWindow, anchor: number, destination: number, magnification: number, nowMs: number): TimelineWindow {
  if (!Number.isFinite(anchor) || !Number.isFinite(destination) || !Number.isFinite(magnification) || magnification <= 0) return w
  const old = w.toMs - w.fromMs
  const span = clampSpan(old / magnification)
  const wanted = w.fromMs + anchor * old - destination * span
  const start = Math.min(Math.max(wanted, nowMs - HISTORY_MS), nowMs + AHEAD_MS - span)
  // A move that leaves the window where it was keeps it today's.
  const isToday = w.isToday && Math.abs(start - w.fromMs) < 1 && Math.abs(span - old) < 1
  const f = (nowMs - start) / span
  return { fromMs: start, toMs: start + span, isToday, nowFraction: isToday || f < 0 || f > 1 ? null : f }
}

const dayNames = new Map<string, Intl.DateTimeFormat>()

function dayName(ms: number, clock: ZoneClock): string {
  const key = clock.timeZone ?? ''
  let f = dayNames.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: clock.timeZone, weekday: 'short', day: 'numeric', month: 'short' })
    dayNames.set(key, f)
  }
  return f.format(ms)
}

/** "Today", "Yesterday", "Tomorrow", or "Fri 23 Oct". */
function dayWord(ms: number, todayMs: number, clock: ZoneClock): string {
  const days = Math.round((startOfDay(ms, clock) - todayMs) / DAY_MS)
  return days === 0 ? 'Today' : days === -1 ? 'Yesterday' : days === 1 ? 'Tomorrow' : dayName(ms, clock)
}

/** What a window is called: a whole day by its name, else its days and times,
 *  "Yesterday 18:00–24:00" or "Yesterday 18:00 – Today 06:00". */
export function windowLabel(w: TimelineWindow, nowMs: number, clock: ZoneClock): string {
  const today = todayWindow(nowMs, clock)
  if (w.isToday || (w.fromMs === today.fromMs && w.toMs === today.toMs)) return 'Today'
  const yesterday = startOfDay(today.fromMs - 12 * HOUR_MS, clock)
  if (w.fromMs === yesterday && w.toMs === today.fromMs) return 'Yesterday'
  const after = startOfDay(today.toMs + 36 * HOUR_MS, clock)
  if (w.fromMs === today.toMs && w.toMs === after) return 'Tomorrow'
  const from = dayWord(w.fromMs, today.fromMs, clock)
  const to = dayWord(w.toMs - 1, today.fromMs, clock)
  const a = clock.label(w.fromMs)
  const b = from === to && clock.minuteOfDay(w.toMs) === 0 ? '24:00' : clock.label(w.toMs)
  return from === to ? `${from} ${a}–${b}` : `${from} ${a} – ${to} ${b}`
}

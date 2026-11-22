/* The car on the one timeline: what it charged, from the box's hourly
 * ledger, and the plan's charging after now as ghost bars. It opens on the
 * six hours behind and the eighteen ahead, following now, since the night's
 * charge is what the car page is for. The iPhone's CarPlan and the car's
 * part of NodeHistory.
 *
 * The ledger stays hourly, zoomed in or not: a mean is never cut into
 * finer steps than the box stored.
 */

import type { CarHour } from './day'
import type { Ahead, ChartSample } from './timeline'
import type { TimelineWindow } from './timeline-window'

const HOUR_MS = 3_600_000

/** The ledger's step. */
export const CAR_STEP_MS = HOUR_MS

const SPAN_MS = 24 * HOUR_MS
const NOW_AT = 0.25

/** The window the car page opens on: six hours back, eighteen ahead, following now. */
export function carOpening(nowMs: number): TimelineWindow {
  return { fromMs: nowMs - NOW_AT * SPAN_MS, toMs: nowMs + (1 - NOW_AT) * SPAN_MS, isToday: false, nowFraction: NOW_AT }
}

/** The window is still the one the page opened on, so the way back to it has nothing to do. */
export function atCarOpening(w: TimelineWindow): boolean {
  return w.nowFraction === NOW_AT && Math.abs(w.toMs - w.fromMs - SPAN_MS) < 1
}

/** The ledger's hours as power means, the watts each hour held on average. */
export function carSamples(hours: readonly CarHour[], fromMs: number): ChartSample[] {
  return hours
    .filter((h) => h.startMs + h.lenMs > fromMs)
    .map((h) => ({ startMs: h.startMs, value: (h.wh * HOUR_MS) / Math.max(1, h.lenMs) }))
}

/** One window the plan charges a car in: its peak when the box gives one, else its energy spread over it. */
export interface PlannedCharge {
  fromMs: number
  toMs: number
  peakW: number | null
  energyWh?: number
}

/** Every charger's planned charging after now, as the plan's ghost bars. Null with none. */
export function carAhead(windows: readonly PlannedCharge[], nowMs: number): Ahead | null {
  const marks = windows
    .filter((w) => w.toMs > nowMs && w.toMs > w.fromMs)
    .map((w) => ({
      startMs: w.fromMs,
      endMs: w.toMs,
      watts: w.peakW ?? ((w.energyWh ?? 0) * HOUR_MS) / Math.max(1, w.toMs - w.fromMs),
    }))
    .sort((a, b) => a.startMs - b.startMs)
  return marks.length ? { kind: 'plan', marks } : null
}

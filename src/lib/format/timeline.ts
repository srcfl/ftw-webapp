/* A node's one timeline: what a moment on it reads, and what its past adds
 * up to. The window it shows is `timeline-window.ts`.
 *
 * The iPhone's `TimelineReading`, `TimelineEnergy` and `SeriesPick`
 * (ftw-app, FTWShared/Charts and FTWKit/State), with the words of
 * `NodeTimeline.swift`.
 *
 * A stored interval mean and a source observation stay different kinds of
 * evidence on one chart. A mean is never resampled into seconds or added to
 * live energy a second time, and a confirmed hole stays a hole.
 */

import type { ZoneClock } from './zone-clock'
import type { TimelineWindow } from './timeline-window'
import { dayLine, type DayNode } from './day'
import { formatPower } from './power'

const HOUR_MS = 3_600_000

// ---- What a moment reads -----------------------------------------------------

/** One stored step: its mean watts as the node shows them, or a hole. */
export interface ChartSample {
  startMs: number
  value: number | null
  /** A hole on its way. Any other hole is one the box has no record for. */
  fetching?: boolean
}

/** One live reading, as the node shows it. `seen` false for a point this
 *  device did not see arrive live. */
export interface LiveSample {
  t: number
  v: number
  seen?: boolean
}

/** One slot of the plan or the forecast after now, as the node shows it. */
export interface AheadMark {
  startMs: number
  endMs: number
  watts: number
}

/** What a node's chart carries after now: the box's plan, drawn as ghost
 *  bars, or a forecast, drawn dashed. */
export interface Ahead {
  kind: 'plan' | 'forecast'
  marks: AheadMark[]
}

export type TimelineReading =
  | { kind: 'mean'; startMs: number; endMs: number; watts: number }
  | { kind: 'observation'; atMs: number; watts: number; seen: boolean }
  | { kind: 'forecast'; startMs: number; endMs: number; watts: number }
  | { kind: 'plan'; startMs: number; endMs: number; watts: number }
  | { kind: 'fetching' }
  | { kind: 'missing' }

export function readingWatts(r: TimelineReading): number | null {
  return r.kind === 'fetching' || r.kind === 'missing' ? null : r.watts
}

/** The index of the time in sorted `ts` nearest `ms`, or -1 for none. */
function nearest(ts: readonly number[], ms: number): number {
  if (ts.length === 0) return -1
  let lo = 0
  let hi = ts.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (ts[mid]! < ms) lo = mid + 1
    else hi = mid
  }
  if (lo > 0 && Math.abs(ts[lo - 1]! - ms) <= Math.abs(ts[lo]! - ms)) return lo - 1
  return lo
}

/**
 * What the timeline reads at `ms`. A nearby observation wins over an
 * overlapping interval mean. Across a source silence the stored mean can
 * still be read as a mean, but never as a fresh observation. An open bucket
 * is on its way, never a mean, and a confirmed hole stays empty. After now
 * only the plan or the forecast reads.
 */
export function readingAt(
  ms: number,
  input: {
    history: readonly ChartSample[]
    sampleMs?: number
    observations: readonly LiveSample[]
    gapMs: number
    nowMs: number
    ahead?: Ahead | null
  }
): TimelineReading {
  const { history, observations, gapMs, nowMs, ahead } = input
  const sampleMs = input.sampleMs ?? 300_000
  if (ms > nowMs) {
    const mark = ahead?.marks.find((m) => m.startMs <= ms && ms < m.endMs)
    if (!ahead || !mark) return { kind: 'missing' }
    return { kind: ahead.kind, startMs: Math.max(nowMs, mark.startMs), endMs: mark.endMs, watts: mark.watts }
  }
  const seen = observations.filter((o) => o.t <= nowMs && Number.isFinite(o.v))
  const i = nearest(seen.map((o) => o.t), ms)
  if (i >= 0 && Math.abs(seen[i]!.t - ms) <= gapMs / 2) {
    const p = seen[i]!
    return { kind: 'observation', atMs: p.t, watts: p.v, seen: p.seen !== false }
  }
  const sample = history.find((s) => s.startMs <= ms && ms < s.startMs + sampleMs)
  if (!sample) return { kind: 'missing' }
  // Energy so far over the whole bucket is not the mean power of the
  // seconds that have gone: an open bucket waits until it closes.
  if (sample.startMs + sampleMs > nowMs) return { kind: 'fetching' }
  if (sample.value === null || !Number.isFinite(sample.value)) return sample.fetching ? { kind: 'fetching' } : { kind: 'missing' }
  return { kind: 'mean', startMs: sample.startMs, endMs: sample.startMs + sampleMs, watts: sample.value }
}

// ---- What the past adds up to -------------------------------------------------

/** Recorded energy inside the visible past only. Live readings and the plan
 *  are deliberately not inputs, so neither can count twice. */
export interface TimelineEnergy {
  inWh: number
  outWh: number
  knownMs: number
  fetchingMs: number
  missingMs: number
  /** A boundary cuts a stored interval: its share uses that interval's
   *  mean, so the words mark the energy as an estimate. */
  prorated: boolean
}

export function recordedEnergy(
  samples: readonly ChartSample[],
  { sampleMs = 300_000, fromMs, toMs, nowMs }: { sampleMs?: number; fromMs: number; toMs: number; nowMs: number }
): TimelineEnergy {
  const e: TimelineEnergy = { inWh: 0, outWh: 0, knownMs: 0, fetchingMs: 0, missingMs: 0, prorated: false }
  const pastEnd = Math.min(toMs, nowMs)
  if (pastEnd <= fromMs) return e
  const closedUntil = Math.floor(nowMs / sampleMs) * sampleMs
  const until = Math.min(pastEnd, closedUntil)
  e.fetchingMs = Math.max(0, pastEnd - Math.max(fromMs, closedUntil))
  for (const s of samples) {
    if (s.startMs + sampleMs > nowMs) continue
    const duration = Math.max(0, Math.min(s.startMs + sampleMs, until) - Math.max(s.startMs, fromMs))
    if (duration <= 0) continue
    if (s.value !== null && Number.isFinite(s.value)) {
      if (duration < sampleMs) e.prorated = true
      e.knownMs += duration
      if (s.value >= 0) e.inWh += (s.value * duration) / HOUR_MS
      else e.outWh -= (s.value * duration) / HOUR_MS
    } else if (s.fetching) {
      e.fetchingMs += duration
    }
  }
  e.missingMs = Math.max(0, pastEnd - fromMs - e.knownMs - e.fetchingMs)
  return e
}

// ---- Which series a chart shows ---------------------------------------------

/** Now's order. */
export const NODE_ORDER: readonly DayNode[] = ['solar', 'battery', 'home', 'grid', 'car']

/** Its own first, the others in Now's order, and never none. */
export function orderedSeries(series: readonly DayNode[], own: DayNode): DayNode[] {
  const rest = NODE_ORDER.filter((n) => n !== own && series.includes(n))
  return [...(series.includes(own) ? [own] : []), ...rest]
}

/** A tap on a chip: in or out, but the last one stays. */
export function toggledSeries(series: readonly DayNode[], tapped: DayNode, own: DayNode): DayNode[] {
  if (series.includes(tapped)) {
    if (series.length <= 1) return [...series]
    return orderedSeries(series.filter((n) => n !== tapped), own)
  }
  return orderedSeries([...series, tapped], own)
}

/** What was kept, read back: unknown names dropped, the node's own series
 *  when nothing is left. */
export function readSeries(stored: string | null | undefined, own: DayNode): DayNode[] {
  const kept = (stored ?? '').split(',').filter((n): n is DayNode => (NODE_ORDER as readonly string[]).includes(n))
  return orderedSeries(kept.length === 0 ? [own] : kept, own)
}

// ---- Words -------------------------------------------------------------------

const NBSP = ' '

/** "1.2 kW", "437 W": the magnitude, never a sign. */
export function power(watts: number): string {
  const p = formatPower(watts)
  return `${p.text}${NBSP}${p.unit}`
}

/** What FTW decides: the battery, the car and the grid those plans leave
 *  over. The home's use and the sun can only be forecast (Fredrik, 24
 *  October 2026). */
export function planned(node: DayNode): boolean {
  return node === 'battery' || node === 'car' || node === 'grid'
}

/** Which way a reading runs, in the node's word. */
export function directionWord(node: DayNode, watts: number): string {
  if (Math.abs(watts) <= 42 && node !== 'home') return 'resting'
  switch (node) {
    case 'solar': return 'producing'
    case 'battery': return watts > 0 ? 'charging' : 'discharging'
    case 'home': return 'using'
    case 'grid': return watts > 0 ? 'buying' : 'selling'
    case 'car': return 'charging'
  }
}

const twoDigits = (n: number) => String(n).padStart(2, '0')

/** "14:35:12", for a live reading. */
export function seconds(ms: number, clock: ZoneClock): string {
  const s = Math.floor((((ms % 60_000) + 60_000) % 60_000) / 1000)
  return `${clock.label(ms)}:${twoDigits(s)}`
}

function span(a: number, b: number, clock: ZoneClock): string {
  return `${clock.label(a)}–${clock.wall(b, true).hm}`
}

/** The tag over the finger: "21:30–21:45 · plan 2.1 kW". */
export function readingWords(r: TimelineReading, atMs: number, clock: ZoneClock): string {
  switch (r.kind) {
    case 'observation': return `${seconds(r.atMs, clock)} · ${r.seen ? '' : 'saved '}${power(r.watts)}`
    case 'mean': return `${span(r.startMs, r.endMs, clock)} · ${power(r.watts)}`
    case 'forecast': return `${span(r.startMs, r.endMs, clock)} · forecast ${power(r.watts)}`
    case 'plan': return `${span(r.startMs, r.endMs, clock)} · plan ${power(r.watts)}`
    case 'fetching': return `${clock.label(atMs)} · Waiting for history`
    case 'missing': return `${clock.label(atMs)} · no data`
  }
}

/** What kind and which way, without the time: " · plan · charging". */
export function readingKind(r: TimelineReading, node: DayNode): string {
  const w = readingWatts(r)
  const way = w === null ? '' : ` · ${directionWord(node, w)}`
  switch (r.kind) {
    case 'observation': return (r.seen ? '' : ' · saved') + way
    case 'mean': return way
    case 'forecast': return ' · forecast' + way
    case 'plan': return ' · plan' + way
    case 'fetching': return ' · Waiting for history'
    case 'missing': return ' · no data'
  }
}

/** The hero's word under a finger: when, what kind if it is not measured,
 *  and which way it ran, "21:30–21:45 · plan · charging". The figure says
 *  the power. */
export function readingWhen(r: TimelineReading, node: DayNode, atMs: number, clock: ZoneClock): string {
  switch (r.kind) {
    case 'observation': return seconds(r.atMs, clock) + readingKind(r, node)
    case 'mean':
    case 'forecast':
    case 'plan': return span(r.startMs, r.endMs, clock) + readingKind(r, node)
    case 'fetching':
    case 'missing': return clock.label(atMs) + readingKind(r, node)
  }
}

/**
 * The line under the chart: what the box recorded in the window's past, in
 * the node's words, and what is missing from it. A window wholly ahead says
 * it is the plan or the forecast.
 */
export function timelineSummary(input: {
  node: DayNode
  window: TimelineWindow
  nowMs: number
  samples: readonly ChartSample[]
  sampleMs: number
  loaded: boolean
  problem: string | null
}): string {
  const { node, window, nowMs } = input
  if (input.problem) return input.problem
  if (window.fromMs >= nowMs) return planned(node) ? 'What FTW plans, not measured.' : 'What FTW forecasts, not measured.'
  const e = recordedEnergy(input.samples, { sampleMs: input.sampleMs, fromMs: window.fromMs, toMs: window.toMs, nowMs })
  if (e.knownMs <= 0) return input.loaded ? 'No recorded energy in this window.' : 'Fetching history…'
  const line = dayLine(node, { inWh: e.inWh, outWh: e.outWh, missingMs: 0 })
  const about = e.prorated ? '≈ ' : ''
  let words = about + line
  // "So far: charged …", the sentence's own first word in lower case.
  if (window.toMs > nowMs) words = `So far: ${about}${line.charAt(0).toLowerCase()}${line.slice(1)}`
  if (e.missingMs >= 600_000) {
    const minutes = Math.round(e.missingMs / 60_000)
    words += ` · ${minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} not recorded`
  }
  return words
}

/** What the chart says over itself when it has nothing to draw, or null. */
export function emptyWords(input: {
  node: DayNode
  window: TimelineWindow
  nowMs: number
  history: readonly ChartSample[]
  sampleMs: number
  observations: readonly LiveSample[]
  ahead: Ahead | null
  loaded: boolean
  problem: string | null
}): string | null {
  const { window, nowMs, sampleMs } = input
  const end = Math.min(window.toMs, nowMs)
  if (window.fromMs >= nowMs) {
    const any = input.ahead?.marks.some((m) => m.startMs < window.toMs && m.endMs > window.fromMs)
    return any ? null : planned(input.node) ? 'No plan for this time.' : 'No forecast for this time.'
  }
  const overlaps = (s: ChartSample) => s.startMs < end && s.startMs + sampleMs > window.fromMs
  if (input.history.some((s) => s.value !== null && overlaps(s))) return null
  if (input.observations.some((o) => o.t >= window.fromMs && o.t <= end)) return null
  if (input.problem) return input.problem
  if (!input.loaded) return 'Fetching history…'
  if (input.history.some((s) => s.fetching && overlaps(s))) return 'Waiting for history'
  return 'No recorded history in this window.'
}

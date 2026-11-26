/* The node timeline's geometry, built once per change of data.
 *
 * The iPhone's HistoryPicture, LiveSeries, AheadPicture and TimelineDrawing
 * (ftw-app, FTWShared/Charts and FTWCharts), cut to what one SVG needs. Per
 * series: the box's stored means as a line through each step's middle, the
 * live readings drawn over them where they cover the same time, and the
 * plan's ghost bars or the forecast's dashed steps after now. Stored means
 * never glow; a live head can. A hole on its way is hatched, a hole the box
 * has no record for is a dotted baseline, and a silence in the live readings
 * longer than three of the device's own read periods breaks the line.
 *
 * Everything is a plain function of its input, in plot coordinates, so the
 * drawing and its tests agree and a finger moving over the chart rebuilds
 * nothing here.
 */

import { formatScaleWatts } from '$lib/format/power'
import { liveRuns } from '$lib/format/node-live'
import type { Ahead, ChartSample, LiveSample } from '$lib/format/timeline'
import type { ZoneClock } from '$lib/format/zone-clock'

export interface TimelineSeries {
  key: string
  /** A design role, never a colour value. */
  color: string
  /** Battery and grid run both ways; their direction words go on the axis. */
  twoWay: boolean
  /** The stored step: five minutes for the box's tiles, an hour for the car. */
  stepMs: number
  /** Means as the node shows them, oldest first. */
  history: readonly ChartSample[]
  /** Live readings as the node shows them, oldest first. */
  observations: readonly LiveSample[]
  /** The longest silence the live line joins. */
  gapMs: number
  ahead: Ahead | null
  /** The box confirms this node live now: only then does its trace take colour. */
  live: boolean
  /** Its words for up and down, for a two-way series: "charging", "discharging". */
  directions?: { up: string; down: string } | undefined
}

export interface Domain {
  lower: number
  upper: number
}

export interface Layer {
  key: string
  color: string
  own: boolean
  live: boolean
  /** The stored means, and their body down to zero for the chart's own series. */
  history: string
  body: string
  /** Where no live run covers the means: the history shows only there. */
  uncovered: { x0: number; x1: number }[]
  /** Holes on their way, hatched; the label shows where it fits. */
  fetching: { x0: number; x1: number; label: boolean }[]
  /** Holes the box has no record for, a dotted baseline. */
  missing: string
  /** The live readings, and their body for the chart's own series. */
  trace: string
  traceBody: string
  /** The last live reading, while it is fresh and live. */
  head: { x: number; y: number } | null
  /** After now: the plan's ghost bars, or the forecast's dashed steps. */
  bars: { x: number; y: number; w: number; h: number }[]
  forecast: string
}

export interface Picture {
  domain: Domain
  zeroY: number
  /** The scale's ends and marks, for the right gutter. */
  rungs: { y: number; label: string }[]
  /** "↑ CHARGING" over zero and "↓ DISCHARGING" under it, when both show. */
  directions: { up: string; down: string } | null
  ticks: { x: number; label: string }[]
  nowX: number | null
  layers: Layer[]
}

// ---- The scale ---------------------------------------------------------------

const STEPS = [1, 1.5, 2, 3, 5, 7.5, 10]

/** The smallest of 1, 1.5, 2, 3, 5 or 7.5 times a power of ten at or above `x`. */
export function nice(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 0
  const e = 10 ** Math.floor(Math.log10(x))
  // 0.9999 keeps 300 from becoming 500 through rounding in log10.
  return (STEPS.find((s) => s * e >= x * 0.9999) ?? 10) * e
}

/**
 * The scale for data from `low` to `high`. Each side of zero ends on a nice
 * step at least 10 % past its peak. It grows at once and shrinks only when
 * the data fills less than 55 % of it, so the labels stay put. `floor` is
 * the least a side with data may reach, and the top when no side has data.
 */
export function stableDomain(low: number, high: number, previous: Domain | null, floor: number): Domain {
  const least = floor > 0 ? nice(floor) : 1
  const up = Math.max(0, Number.isFinite(high) ? high : 0)
  const down = Math.max(0, Number.isFinite(low) ? -low : 0)
  const side = (peak: number, before: number | null) => {
    const target = peak > 0 ? Math.max(nice(peak * 1.1), least) : 0
    if (before === null) return target
    if (target > before) return target
    if (peak < before * 0.55) return target
    return before
  }
  let top = side(up, previous ? Math.max(0, previous.upper) : null)
  const bottom = side(down, previous ? Math.max(0, -previous.lower) : null)
  if (top === 0 && bottom === 0) top = least
  return { lower: -bottom, upper: top }
}

/** The marks between the ends: at most two round multiples, never zero and
 *  none within half a step of an end. */
export function rungsOf(d: Domain): number[] {
  const span = d.upper - d.lower
  if (!(span >= 10) || !Number.isFinite(span)) return []
  const e = 10 ** Math.floor(Math.log10(span / 6))
  for (const m of [1, 10]) {
    for (const s of [1, 2, 2.5, 5, 10]) {
      const step = s * e * m
      const eps = step * 1e-6
      const marks: number[] = []
      for (let v = Math.ceil(d.lower / step) * step; v < d.upper - eps; v += step) {
        const room = Math.min(v - d.lower, d.upper - v)
        if (room >= step / 2 - eps && Math.abs(v) > eps) marks.push(v)
      }
      if (marks.length <= 2) return marks
    }
  }
  return []
}

// ---- Lines ----------------------------------------------------------------------

type Pt = readonly [number, number]

const r = (v: number) => Math.round(v * 10) / 10

/** A Steffen monotone cubic through the points: it invents no peaks. */
export function monotone(points: readonly Pt[]): string {
  if (points.length === 0) return ''
  const [x0, y0] = points[0]!
  if (points.length === 1) return `M${r(x0)} ${r(y0)}h0.1`
  const n = points.length
  const h: number[] = []
  const s: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1]![0] - points[i]![0]
    h.push(dx)
    s.push(dx === 0 ? 0 : (points[i + 1]![1] - points[i]![1]) / dx)
  }
  const m = new Array<number>(n)
  m[0] = s[0]!
  m[n - 1] = s[n - 2]!
  for (let i = 1; i < n - 1; i++) {
    const p = (s[i - 1]! * h[i]! + s[i]! * h[i - 1]!) / (h[i - 1]! + h[i]! || 1)
    m[i] = (Math.sign(s[i - 1]!) + Math.sign(s[i]!)) * Math.min(Math.abs(s[i - 1]!), Math.abs(s[i]!), 0.5 * Math.abs(p))
  }
  let d = `M${r(x0)} ${r(y0)}`
  for (let i = 0; i < n - 1; i++) {
    const [ax, ay] = points[i]!
    const [bx, by] = points[i + 1]!
    const t = h[i]! / 3
    d += `C${r(ax + t)} ${r(ay + m[i]! * t)} ${r(bx - t)} ${r(by - m[i + 1]! * t)} ${r(bx)} ${r(by)}`
  }
  return d
}

/** The same line closed down to `baseY`, for a body. */
function closed(points: readonly Pt[], baseY: number): string {
  if (points.length < 2) return ''
  return `${monotone(points)}L${r(points[points.length - 1]![0])} ${r(baseY)}L${r(points[0]![0])} ${r(baseY)}Z`
}

/** Readings closer together than `widthMs`, averaged into one point each, the
 *  first and the head kept as they are: a long window draws its shape, not
 *  every second. */
export function binned(samples: readonly LiveSample[], widthMs: number): LiveSample[] {
  if (samples.length <= 2 || widthMs <= 0) return [...samples]
  const out: LiveSample[] = [samples[0]!]
  let bin = Math.floor(samples[1]!.t / widthMs)
  let sumT = 0
  let sumV = 0
  let count = 0
  const flush = () => {
    if (count) out.push({ t: sumT / count, v: sumV / count })
    sumT = sumV = count = 0
  }
  for (let i = 1; i < samples.length - 1; i++) {
    const s = samples[i]!
    const b = Math.floor(s.t / widthMs)
    if (b !== bin) {
      flush()
      bin = b
    }
    sumT += s.t
    sumV += s.v
    count++
  }
  flush()
  out.push(samples[samples.length - 1]!)
  return out
}

// ---- The picture ------------------------------------------------------------------

export interface PictureInput {
  /** The chart's own series first. */
  series: readonly TimelineSeries[]
  fromMs: number
  toMs: number
  nowMs: number
  width: number
  height: number
  /** The least the scale reaches, so a quiet node's noise stays small. */
  floorW: number
  previous: Domain | null
  clock: ZoneClock
  /** The words over a hole on its way, and the room they need. */
  fetchingWidth?: number
}

/** The hours along the bottom: at short scales minutes, at long ones the date. */
function ticksOf(fromMs: number, toMs: number, clock: ZoneClock): { ms: number; label: string }[] {
  const span = toMs - fromMs
  const H = 3_600_000
  const step = span <= 10 * 60_000 ? 60_000 : span <= 30 * 60_000 ? 300_000 : span <= H ? 900_000
    : span <= 6 * H ? H : span <= 26 * H ? 6 * H : 12 * H
  const out: { ms: number; label: string }[] = []
  let at = clock.alignDown(fromMs + step, step)
  while (at < toMs - span * 0.04) {
    const midnight = span >= 24 * H && clock.minuteOfDay(at) === 0
    out.push({ ms: at, label: midnight ? dateLabel(at, clock) : clock.label(at) })
    // The next tick on the clock, not a fixed step of elapsed time, so
    // 06:00 stays 06:00 the night the clock turns.
    at = clock.alignDown(at + step * 1.5, step)
  }
  return out
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()
function dateLabel(ms: number, clock: ZoneClock): string {
  const key = clock.timeZone ?? ''
  let f = dateFormats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: clock.timeZone, day: 'numeric', month: 'short' })
    dateFormats.set(key, f)
  }
  return f.format(ms)
}

export function timelinePicture(input: PictureInput): Picture {
  const { series, fromMs, toMs, width, height } = input
  const span = Math.max(1, toMs - fromMs)
  const nowMs = input.nowMs
  const xOf = (ms: number) => ((ms - fromMs) / span) * width
  const pastEnd = Math.min(toMs, nowMs)

  // The scale: what shows in the window, every series, stored, live and ahead.
  let low = 0
  let high = 0
  const see = (v: number | null | undefined) => {
    if (v === null || v === undefined || !Number.isFinite(v)) return
    if (v < low) low = v
    if (v > high) high = v
  }
  for (const s of series) {
    for (const h of s.history) if (h.startMs + s.stepMs > fromMs && h.startMs < pastEnd && h.startMs + s.stepMs <= nowMs) see(h.value)
    for (const o of s.observations) if (o.t >= fromMs && o.t <= pastEnd) see(o.v)
    if (toMs > nowMs) for (const m of s.ahead?.marks ?? []) if (m.endMs > Math.max(fromMs, nowMs) && m.startMs < toMs) see(m.watts)
  }
  const domain = stableDomain(low, high, input.previous, input.floorW)
  const yOf = (v: number) => height - ((v - domain.lower) / (domain.upper - domain.lower)) * height
  const zeroY = yOf(0)

  const layers = series.map((s, i) => layerOf(s, i === 0))

  function layerOf(s: TimelineSeries, own: boolean): Layer {
    // The live readings, joined over short silences.
    const kept = s.observations.filter((o) => o.t <= nowMs && o.t >= fromMs - s.gapMs && o.t <= toMs + s.gapMs)
    const runs = liveRuns(kept, s.gapMs)
    const binMs = (span / Math.max(1, width)) * 1.5
    let trace = ''
    let traceBody = ''
    const covered: [number, number][] = []
    for (const run of runs) {
      const pts = binned(run, binMs).map((o) => [xOf(o.t), yOf(o.v)] as const)
      trace += monotone(pts)
      if (own) traceBody += closed(pts, zeroY)
      // A lone reading is a point, not a stretch: it hides no history.
      if (run.length > 1) covered.push([xOf(run[0]!.t), xOf(run[run.length - 1]!.t)])
    }
    const last = kept[kept.length - 1]
    const head = s.live && last && nowMs - last.t <= s.gapMs ? { x: xOf(last.t), y: yOf(last.v) } : null

    // Where the means show: everywhere the live runs do not cover.
    const uncovered: { x0: number; x1: number }[] = []
    let cursor = -width
    for (const [a, b] of covered.sort((p, q) => p[0] - q[0])) {
      if (a > cursor) uncovered.push({ x0: cursor, x1: a })
      cursor = Math.max(cursor, b)
    }
    uncovered.push({ x0: cursor, x1: width * 2 })

    // The stored means through each step's middle; a step still open is on
    // its way, never a value. Long windows average steps into one point
    // per few pixels, a hole only where every step in it is one.
    const steps = s.history.filter((h) => h.startMs + s.stepMs > fromMs - s.stepMs && h.startMs < toMs + s.stepMs)
    const perPoint = Math.max(1, Math.floor((3 * span) / Math.max(1, width) / s.stepMs))
    let history = ''
    let body = ''
    let segment: Pt[] = []
    const end = () => {
      history += monotone(segment)
      if (own) body += closed(segment, zeroY)
      segment = []
    }
    for (let k = 0; k < steps.length; k += perPoint) {
      const group = steps.slice(k, k + perPoint).filter((h) => h.startMs + s.stepMs <= nowMs)
      const values = group.map((h) => h.value).filter((v): v is number => v !== null && Number.isFinite(v))
      if (values.length === 0 || values.length < group.length / 2) {
        if (segment.length) end()
        continue
      }
      const first = group[0]!.startMs
      const last = group[group.length - 1]!.startMs + s.stepMs
      segment.push([xOf((first + last) / 2), yOf(values.reduce((a, b) => a + b, 0) / values.length)])
    }
    if (segment.length) end()

    // Holes: on their way, or none on record. Only the chart's own.
    const fetching: Layer['fetching'] = []
    let missing = ''
    if (own) {
      let open = null as { x0: number; x1: number; kind: 'fetching' | 'missing' } | null
      const close = () => {
        if (!open) return
        if (open.kind === 'fetching') {
          const free = freeWidth(open.x0, open.x1, covered)
          fetching.push({ x0: open.x0, x1: open.x1, label: free >= (input.fetchingWidth ?? 120) + 8 })
        } else {
          missing += `M${r(open.x0)} ${r(zeroY)}H${r(open.x1)}`
        }
        open = null
      }
      for (const h of s.history) {
        if (h.startMs + s.stepMs <= fromMs || h.startMs >= pastEnd) continue
        const isOpen = h.startMs + s.stepMs > nowMs
        const kind = isOpen || (h.value === null && h.fetching) ? 'fetching' : h.value === null ? 'missing' : null
        const x0 = Math.max(0, xOf(h.startMs))
        const x1 = Math.min(xOf(pastEnd), xOf(h.startMs + s.stepMs))
        if (kind && open?.kind === kind && Math.abs(open.x1 - x0) < 0.5) open.x1 = x1
        else {
          close()
          if (kind && x1 > x0) open = { x0, x1, kind }
        }
      }
      close()
    }

    // After now: the plan's ghost bars, or the forecast's dashed steps.
    const bars: Layer['bars'] = []
    let forecast = ''
    if (s.ahead && toMs > nowMs) {
      const marks = s.ahead.marks
        .filter((m) => m.endMs > Math.max(fromMs, nowMs) && m.startMs < toMs)
        .sort((a, b) => a.startMs - b.startMs)
      let lastEnd: number | null = null
      for (const m of marks) {
        const a = xOf(Math.max(m.startMs, nowMs, fromMs))
        const b = xOf(Math.min(m.endMs, toMs))
        if (b <= a) continue
        const y = yOf(m.watts)
        if (s.ahead.kind === 'plan') {
          const gap = Math.min(1, (b - a) * 0.15)
          bars.push({ x: r(a + gap / 2), y: r(Math.min(y, zeroY)), w: r(Math.max(0.5, b - a - gap)), h: r(Math.abs(zeroY - y)) })
        } else {
          forecast += lastEnd !== null && Math.abs(lastEnd - m.startMs) < 1 ? `V${r(y)}H${r(b)}` : `M${r(a)} ${r(y)}H${r(b)}`
          lastEnd = m.endMs
        }
      }
    }

    return { key: s.key, color: s.color, own, live: s.live, history, body, uncovered, fetching, missing, trace, traceBody, head, bars, forecast }
  }

  // The scale's ends and marks; zero has its own line.
  const rungs = [domain.upper, ...rungsOf(domain), ...(domain.lower < 0 ? [domain.lower] : [])]
    .map((v) => ({ y: r(yOf(v)), label: formatScaleWatts(v) }))
  const own = series[0]
  const directions = own?.twoWay && own.directions && domain.lower < 0 && domain.upper > 0
    ? { up: `↑ ${own.directions.up.toUpperCase()}`, down: `↓ ${own.directions.down.toUpperCase()}` }
    : null

  const nowX = nowMs > fromMs && nowMs < toMs ? r(xOf(nowMs)) : null
  // The hours, clear of NOW.
  const ticks = ticksOf(fromMs, toMs, input.clock)
    .map((t) => ({ x: r(xOf(t.ms)), label: t.label }))
    .filter((t) => nowX === null || Math.abs(t.x - nowX) > 30)

  return { domain, zeroY: r(zeroY), rungs, directions, ticks, nowX, layers }
}

/** How much of a stretch no live run covers. */
function freeWidth(x0: number, x1: number, covered: readonly [number, number][]): number {
  let left = x1 - x0
  for (const [a, b] of covered) {
    const lo = Math.max(x0, a)
    const hi = Math.min(x1, b)
    if (hi > lo) left -= hi - lo
  }
  return Math.max(0, left)
}

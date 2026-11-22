/* What a node's page says around its timeline: the footer that says how the
 * reading reaches this device, from which device and how often that device
 * reads, and the hero's second fact. Plain values, so each can be tested.
 *
 * The iPhone's `NodeLive`, `NodeFreshness` and `LiveSeries.period`
 * (ftw-app, FTWKit/State and FTWShared/Charts), in its words.
 */

import type { CarrierState, SourceState } from '$lib/protocol/types'
import type { SessionState } from '$lib/protocol/session'
import { ZoneClock } from './zone-clock'
import { kwh, type DayNode } from './day'
import { fixed } from './day'
import { SavingsMoney } from './savings-glance'
import type { Forecast } from './plan-entry'
import type { LiveSample } from './timeline'

/** At or under this a node rests, as Now's ring reads it. */
const IDLE_W = 42

/** Whether one node's reading is live: how frames reach this device and
 *  whether the device behind this one reading answers. Two facts, never one. */
export interface NodeFreshness {
  carrier: CarrierState
  srcState: SourceState
  /** How old the reading is. Null when the box cannot place it. */
  ageMs: number | null
  /** The device behind the reading, as the box names it. */
  sourceName: string | null
}

const CONNECTED = new Set<CarrierState>(['relay', 'tunnel', 'webrtc', 'cloud'])

export function isLive(f: NodeFreshness): boolean {
  return CONNECTED.has(f.carrier) && f.srcState === 'live'
}

/**
 * One field's freshness, from the session as it stands: its source in the
 * box's dictionary, that source's state, and how long the stream has been
 * quiet. A field the box computes itself has no source of its own and takes
 * `fallback`, the home's.
 */
export function nodeFreshness(input: {
  fid: number
  session: Pick<SessionState, 'fields' | 'dict' | 'sources' | 'uptimeMs'>
  carrier: CarrierState
  /** Wall time since the stream last spoke, 0 while it streams. */
  streamQuietMs: number
  /** Time on the shelf, for readings off the disk; null while connected. */
  shelfMs: number | null
  fallback: SourceState
}): NodeFreshness {
  const { fid, session, carrier } = input
  if (!session.fields.has(fid)) return { carrier, srcState: 'never', ageMs: null, sourceName: null }
  const srcId = session.dict[String(fid)]?.srcId ?? null
  const source = srcId ? session.sources.get(srcId) : undefined
  let state: SourceState = srcId === null ? input.fallback : (source?.state ?? 'never')
  let age: number | null = source ? session.uptimeMs - source.lastOkMs : null
  if (age !== null && age < 0) age = null
  if (input.shelfMs !== null) {
    // Off the disk every state is as it was written; the shelf is part of
    // the age.
    if (state === 'live') state = 'stale'
    age = (age ?? 0) + input.shelfMs
  } else if (input.streamQuietMs > 0) {
    // A stream gone quiet is not live however healthy it looked.
    if (state === 'live') state = 'lagging'
    if (age !== null) age += input.streamQuietMs
  }
  return { carrier, srcState: state, ageMs: age, sourceName: source?.name ?? null }
}

/** The device as the box names it, in the footer's caps: "sungrow_sh10"
 *  reads "SUNGROW SH10". Null when the box gives no name. */
export function deviceName(name: string | null | undefined): string | null {
  const words = (name ?? '').split(/[_\- ]+/).filter(Boolean)
  return words.length === 0 ? null : words.join(' ').toUpperCase()
}

const VIA: Record<CarrierState, string> = {
  relay: 'VIA RELAY',
  tunnel: 'ENCRYPTED VIA FTW CLOUD',
  webrtc: 'VIA DIRECT LINK',
  cloud: 'VIA FTW CLOUD',
  cache: 'SAVED ON THIS PHONE',
  none: 'NOT CONNECTED',
}

/**
 * The foot of a node's page: how the reading reaches this device, the
 * device behind it, and how often that device reads, as in "VIA RELAY ·
 * SUNGROW · READS EVERY 1 S". The home has no device of its own: the box
 * calculates it. While the status line under the title gives the home's
 * age (`titleSaysAge`) the footer does not repeat it; otherwise a node that
 * is not live starts with its own, "○ AS OF 14:05", a clock time and never a
 * count of seconds.
 */
export function nodeFooter(
  node: DayNode,
  f: NodeFreshness,
  { periodMs, titleSaysAge, nowMs, clock }: { periodMs: number | null; titleSaysAge: boolean; nowMs: number; clock: ZoneClock }
): string {
  const device = node === 'home' ? 'CALCULATED' : deviceName(f.sourceName)
  const parts = [VIA[f.carrier], ...(device ? [device] : [])]
  if (!titleSaysAge && !isLive(f)) {
    const head =
      f.srcState === 'never' && f.ageMs === null
        ? 'NO READING YET'
        : f.ageMs !== null
          ? `AS OF ${clock.label(nowMs - f.ageMs)}`
          : 'NOT LIVE'
    // A device that is not live reads at no cadence worth naming.
    return [`○ ${head}`, ...parts].join(' · ')
  }
  if (periodMs !== null && f.carrier !== 'cache' && f.carrier !== 'none') {
    parts.push(`READS EVERY ${Math.max(1, Math.round(periodMs / 1000))} S`)
  }
  return parts.join(' · ')
}

/**
 * The device's read period, from how often its value changes. A reading that
 * repeats the last one only lengthens the time to the next change, so the
 * period is near the short end: the fifth of the times between one new value
 * and the next. Null when it changed too seldom to tell.
 */
export function readPeriod(samples: readonly LiveSample[]): number | null {
  const changes: number[] = []
  let last: LiveSample | null = null
  let lastChange: number | null = null
  for (const s of samples) {
    if (last && s.v !== last.v) {
      if (lastChange !== null) changes.push(s.t - lastChange)
      lastChange = s.t
    }
    last = s
  }
  if (changes.length < 3) return null
  const short = changes.sort((a, b) => a - b)[Math.floor(changes.length / 5)]!
  return Math.min(Math.max(Math.round(short / 1000) * 1000, 1000), 120_000)
}

/** A silence up to this many read periods is joined. */
export const JOIN_PERIODS = 3

/**
 * Live readings into runs, split at each silence longer than `gapMs`. The
 * line joins short silences; only a longer one breaks it.
 */
export function liveRuns(samples: readonly LiveSample[], gapMs: number): LiveSample[][] {
  const runs: LiveSample[][] = []
  let run: LiveSample[] = []
  for (const s of samples) {
    const prev = run[run.length - 1]
    if (prev && s.t - prev.t > gapMs) {
      runs.push(run)
      run = []
    }
    run.push(s)
  }
  if (run.length) runs.push(run)
  return runs
}

// ---- The hero's second fact -----------------------------------------------------

/** The grid's cost an hour at this moment's price: "≈ 2.94 kr/h", or what
 *  selling earns. An estimate, and it says so. */
export function gridCost(watts: number, priceMinor: number | null, currency: string): string | null {
  if (priceMinor === null || Math.abs(watts) <= IDLE_W) return null
  const perHour = Math.abs((priceMinor * watts) / 1000 / 100)
  const figure = `${fixed(perHour, perHour >= 100 ? 0 : 2)} ${new SavingsMoney(currency || 'SEK').unit}/h`
  return watts > 0 ? `≈ ${figure}` : `earns ≈ ${figure}`
}

/** "82 % of forecast", for the sun in this hour. Null when the forecast says
 *  too little to compare. */
export function solarShare(madeW: number, forecastW: number | null): string | null {
  if (forecastW === null || forecastW <= 100 || madeW < 0) return null
  return `${Math.round((madeW / forecastW) * 100)} % of forecast`
}

/**
 * The sun's outlook from the forecast the box already sent: "11 kWh
 * expected" for the rest of today while it shines, and "sun from about
 * 07:45" while it is down or nearly gone. Null with no forecast, so the page
 * invents nothing.
 */
export function solarOutlook(forecast: readonly Forecast[], nowMs: number, clock: ZoneClock, midnightAfterMs: number): string | null {
  const ahead = forecast.filter((f) => f.startMs + f.durationMs > nowMs).sort((a, b) => a.startMs - b.startMs)
  const current = ahead[0]
  // A plan made this minute may start a few seconds from now; one that
  // starts more than a slot away says nothing of the sun now.
  if (!current || current.startMs - nowMs >= Math.max(current.durationMs, 60_000)) return null
  const restWh = ahead.reduce((sum, s) => {
    const from = Math.max(s.startMs, nowMs)
    const to = Math.min(s.startMs + s.durationMs, midnightAfterMs)
    return to > from ? sum + (s.pvW * (to - from)) / 3_600_000 : sum
  }, 0)
  if (current.pvW > IDLE_W && restWh >= 100) return `${kwh(restWh)} expected`
  // The next rise: the first slot with sun after the dark one now or next.
  const dark = current.pvW > IDLE_W ? ahead.findIndex((s) => s.pvW <= IDLE_W) : 0
  if (dark < 0) return null
  const rise = ahead.slice(dark).find((s) => s.pvW > IDLE_W)
  return rise ? `sun from about ${clock.label(rise.startMs)}` : null
}

/** Where the home's power comes from this second, as shares of one: the
 *  sun, the battery and the grid. Signs as the box gives them. */
export function homeShares(pvW: number, batteryW: number, gridW: number): { sun: number; battery: number; grid: number } | null {
  const sun = Math.max(0, -pvW)
  const battery = Math.max(0, -batteryW)
  const grid = Math.max(0, gridW)
  const total = sun + battery + grid
  if (total <= IDLE_W) return null
  return { sun: sun / total, battery: battery / total, grid: grid / total }
}

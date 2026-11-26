/* The words of the home's "Are we in control?" sheet, as the iPhone's
 * ControlSheet.swift says them: the answer from the stream alone
 * (InControl), how the readings reach this phone (the band's words) and
 * the mode's name. Core decides; this only words it.
 */

import type { SessionPhase } from '$lib/protocol/session'
import type { CarrierState, Source, SourceState } from '$lib/protocol/types'
import { styleForK } from './plan-prefs'
import { REACHING_FOR_MS, clock } from '$lib/state/status-line'

export type AnswerTone = 'ok' | 'neutral' | 'warning' | 'alarm' | 'stale'

export interface Answer {
  tone: AnswerTone
  title: string
  detail: string | null
}

/**
 * "Is FTW in control?" from the stream alone: the box's dispatch block and
 * each source's state. Green only while frames arrive and nothing blocks it;
 * from a cache it is grey and dated.
 */
export function inControl(a: {
  streaming: boolean
  lastKnownMs: number | null
  dispatchBlockedBy: readonly string[]
  sources: ReadonlyMap<string, Pick<Source, 'kind' | 'name' | 'state'>>
  zone?: string | null
}): Answer {
  if (!a.streaming) {
    return {
      tone: 'stale',
      title: 'Not live right now',
      detail: a.lastKnownMs !== null ? `Last known ${clock(a.lastKnownMs, a.zone)}.` : 'Waiting for your box.',
    }
  }
  if (a.dispatchBlockedBy.length > 0) {
    return { tone: 'warning', title: 'FTW is not in control right now', detail: 'A meter stopped reporting. Your home runs on grid power as usual.' }
  }
  const quiet = [...a.sources.values()].filter((s) => s.state === 'stale' || s.state === 'down').sort((x, y) => x.name.localeCompare(y.name))
  const [first] = quiet
  if (first) {
    const title = quiet.length === 1 ? `${noun(first.kind)} is not reporting` : `${quiet.length} devices are not reporting`
    return { tone: 'warning', title, detail: first.name || null }
  }
  return { tone: 'ok', title: 'Yes, FTW is in control', detail: 'Nothing blocks it, and every device reports.' }
}

function noun(kind: string): string {
  switch (kind) {
    case 'meter': return 'The meter'
    case 'inverter': return 'The inverter'
    case 'battery': return 'The battery'
    case 'charger':
    case 'ev': return 'The charger'
    default: return 'A device'
  }
}

/** How the readings reach this phone, in the band's words: the sheet's
 *  "Readings" row. Carrier names live here, one tap away, not on the line. */
export function readingsWords(r: {
  carrier: CarrierState
  transport: CarrierState
  srcState: SourceState
  phase: SessionPhase
  waitMs: number
  noCarrier: boolean
  lastReadingMs: number | null
  zone?: string | null
}): string {
  if (r.carrier === 'tunnel' || r.carrier === 'cloud') {
    switch (r.srcState) {
      case 'live': return 'Live, encrypted via FTW Cloud'
      case 'never': return 'Encrypted via FTW Cloud · no reading yet'
      case 'down': return 'Encrypted via FTW Cloud · a device stopped responding'
      default: return 'Encrypted via FTW Cloud · readings'
    }
  }
  if (r.carrier === 'relay' || r.carrier === 'webrtc') {
    const home = r.carrier === 'webrtc'
    switch (r.srcState) {
      case 'live': return home ? 'Live at home' : 'Live via encrypted relay'
      case 'never': return home ? 'Home link connected · no reading yet' : 'Encrypted relay connected · no reading yet'
      case 'down': return home ? 'Home link connected · a device stopped responding' : 'Encrypted relay connected · a device stopped responding'
      default: return home ? 'Home link connected · readings' : 'Encrypted relay connected · readings'
    }
  }
  if (r.phase === 'terminated') return 'Access ended'
  if (r.phase === 'booting') return 'Your box is starting'
  const reaching = !r.noCarrier && ['idle', 'handshaking', 'subscribing', 'failed'].includes(r.phase)
  if (reaching && r.waitMs < REACHING_FOR_MS) {
    if (r.phase === 'failed') return 'Reconnecting to your box'
    if (r.phase === 'subscribing') return 'Waiting for live readings'
    if (r.phase === 'handshaking' && r.transport === 'relay') return 'Securing encrypted relay'
    if (r.phase === 'handshaking' && r.transport === 'tunnel') return 'Securing link via FTW Cloud'
    if (r.phase === 'handshaking' && r.transport === 'webrtc') return 'Securing home link'
    return 'Connecting to your box'
  }
  return reaching && r.lastReadingMs !== null
    ? `Can't reach your box · last reading ${clock(r.lastReadingMs, r.zone)}`
    : "Can't reach your box"
}

/** The iPhone's names for the box's modes. A mode this app has never heard
 *  of keeps the box's own label: the box is the authority on what exists. */
const MODE_NAMES: Record<string, string> = {
  planner_passive_arbitrage: 'Plan',
  planner_arbitrage: 'Plan, selling too',
  planner_self: 'Plan for own use',
  planner_cheap: 'Plan for cheap hours',
  self_consumption: 'Own use',
  peak_shaving: 'Peak shaving',
  charge: 'Charge the battery',
  idle: 'Stop batteries',
}

/** "Plan · Balanced", or a manual mode's name. Null while no mode is known. */
export function modeLabel(key: string | null | undefined, boxLabel: string | null | undefined, safetyK: number | null): string | null {
  if (!key) return null
  if (key.startsWith('planner_') && safetyK !== null) return `Plan · ${styleForK(safetyK).style.name}`
  return MODE_NAMES[key] ?? boxLabel ?? key
}

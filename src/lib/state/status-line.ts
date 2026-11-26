/* The mono line under every tab's title, as the iPhone says it.
 *
 * Whether what is on screen is now, and who controls the home:
 * `● LIVE · FTW IN CONTROL`, `○ NOT LIVE · AS OF 14:05 · FTW IN CONTROL`,
 * `● LIVE · ▲ PAUSED · METER STALE`, `● LIVE · ▲ BATTERY · NOT FOLLOWING`.
 *
 * It never counts seconds. Live is a lit dot; anything else is a hollow ring
 * and the clock time of the oldest reading on screen, which holds still. A
 * mode change takes the second half of the line until the box has answered,
 * then the line returns. Each part is its own words, so the line can keep
 * the parts that stay and fade in only the new one.
 *
 * A port of the iPhone's StatusLine.swift (FTWKit/State) and the tone half
 * of Freshness.swift; a change to one belongs in both.
 */

import { controlStatus, type ControlFeedback } from '$lib/format/control-feedback.js'
import { FID } from '$lib/format/explanation'
import type { SessionState } from '$lib/protocol/session'
import type { CarrierState, SourceState } from '$lib/protocol/types'

export type Dot = 'lit' | 'hollow'
export type Tone = 'ink' | 'live' | 'alarm'

export interface Part {
  text: string
  tone: Tone
  /** What stands between this part and the one before it. */
  joiner: string
  /** A part the line may leave out when it has no room: the hollow dot and
   *  the clock time still say it (NOT LIVE). */
  spare: boolean
}

/** Where a tap on the line leads: the control sheet, or the same sheet
 *  opened on what to do because the box is out of reach. */
export type Opens = 'control' | 'help'

export interface StatusLine {
  dot: Dot
  parts: Part[]
  opens: Opens
}

/** How the readings reach this phone, as one word. */
export type Reach =
  | 'live'
  /** Connected, and what is on screen is not live. */
  | 'settled'
  | 'connecting'
  | 'cantReach'
  /** The phone itself has no network. */
  | 'offline'
  /** The relay serves as many phones as it can for this home. */
  | 'busy'
  | 'starting'
  | 'ended'
  | 'demo'
  /** The demo's simulated stream has gone quiet. */
  | 'demoQuiet'

/** Who runs the home, as the stream and the box say it. */
export type Control =
  | { kind: 'ftw' }
  /** A manual mode: FTW does not plan meanwhile. */
  | { kind: 'you' }
  /** The box stopped dispatch because the site meter went quiet. */
  | { kind: 'paused' }
  /** Devices the box reads stopped reporting. */
  | { kind: 'quiet'; count: number }
  /** Core's own warnings and alarms: devices that need a look. */
  | { kind: 'attention'; rows: ControlFeedback[] }
  | { kind: 'unknown' }

/** How far the box has confirmed a mode change. */
export type Receipt = 'waiting' | 'sent' | 'accepted' | 'confirmed' | 'unconfirmed' | 'refused'

/** How long an answer from the box holds the line before the line returns. */
export const RECEIPT_SHOWN_MS = 4_000

export interface Facts {
  reach: Reach
  /** The box's own progress while it starts. */
  bootPct?: number | null
  control?: Control
  receipt?: Receipt | null
  /** The oldest reading on screen, wall clock. Null while live or before anything was read. */
  asOfMs?: number | null
  /** The household's time zone, as the box names it. */
  zone?: string | null
}

const part = (text: string, tone: Tone = 'ink', joiner = ' · ', spare = false): Part => ({ text, tone, joiner, spare })
const alarm = (text: string) => part(text, 'alarm')

export function makeStatusLine(f: Facts): StatusLine {
  const parts: Part[] = []
  const control = f.control ?? { kind: 'unknown' }
  let dot: Dot = 'hollow'
  let opens: Opens = 'control'
  const asOf = f.asOfMs != null ? part(`AS OF ${clock(f.asOfMs, f.zone)}`) : null
  const alarmed = control.kind === 'paused' || control.kind === 'quiet' || control.kind === 'attention'
  // An old reading's time alone reads as now when it is a minute old: where
  // the rest of the line does not say what is wrong, it says NOT LIVE first.
  const notLive = f.asOfMs == null || alarmed ? null : part('NOT LIVE', 'ink', ' · ', true)
  // The second half says who controls the home only when the first half is
  // about the readings, not about reaching the box.
  let says = true
  const add = (...more: (Part | null)[]) => parts.push(...more.filter((p): p is Part => p !== null))
  switch (f.reach) {
    case 'live':
      dot = 'lit'
      add(part('LIVE'))
      break
    case 'demo':
      dot = 'lit'
      add(part('DEMO'))
      break
    case 'demoQuiet':
      add(part('DEMO'), notLive, asOf)
      says = false
      break
    case 'settled':
    case 'connecting':
      // With a cache on screen the cache is the news; the handshake is
      // normal and needs no word. Connected with nothing yet is connecting.
      if (asOf) add(notLive, asOf)
      else {
        add(part('CONNECTING…'))
        says = false
      }
      break
    case 'cantReach':
      add(asOf, part("CAN'T REACH THE BOX"))
      opens = 'help'
      says = false
      break
    case 'offline':
      add(asOf, part('PHONE OFFLINE'))
      says = false
      break
    case 'busy':
      add(asOf, part('FTW BUSY'))
      says = false
      break
    case 'starting':
      add(part('BOX STARTING'), f.bootPct != null ? part(percent(f.bootPct)) : null)
      says = false
      break
    case 'ended':
      add(part('ACCESS ENDED'))
      says = false
      break
  }
  if (f.receipt && f.reach !== 'ended') add(...receiptParts(f.receipt))
  // What is wrong outranks saying the home is simulated.
  else if (alarmed && says) add(...controlParts(control))
  else if (f.reach === 'demo') add(part('SIMULATED HOME'))
  else if (says) add(...controlParts(control))
  return { dot, parts, opens }
}

function controlParts(c: Control): Part[] {
  switch (c.kind) {
    case 'ftw': return [part('FTW IN CONTROL')]
    case 'you': return [part("YOU'RE IN CONTROL")]
    case 'paused': return [alarm('▲ PAUSED'), alarm('METER STALE')]
    case 'quiet': return [alarm(c.count === 1 ? '▲ 1 DEVICE QUIET' : `▲ ${c.count} DEVICES QUIET`)]
    case 'attention': {
      // One device by its kind and the sheet's own title for it; more by
      // their count. The sheet says why.
      const [row] = c.rows
      if (!row) return []
      if (c.rows.length > 1) return [alarm(`▲ ${c.rows.length} DEVICES NEED A LOOK`)]
      return [alarm(`▲ ${deviceKind(row).toUpperCase()}`), alarm(controlStatus(row).title.toUpperCase())]
    }
    case 'unknown': return []
  }
}

/** The receipt in the receipt log's words, a part per step, so a step that
 *  stays keeps its place: `SENT ▸`, `SENT ▸ ACCEPTED ▸`, `SENT ▸ CONFIRMED`. */
function receiptParts(r: Receipt): Part[] {
  const sent = part('SENT ▸')
  switch (r) {
    case 'waiting': return [part('SENDING…')]
    case 'sent': return [sent]
    case 'accepted': return [sent, part('ACCEPTED ▸', 'ink', ' ')]
    case 'confirmed': return [sent, part('CONFIRMED', 'live', ' ')]
    case 'unconfirmed': return [alarm('▲ NOT CONFIRMED')]
    case 'refused': return [alarm('▲ REFUSED')]
  }
}

/** The line as one string, for a screen reader and a test. */
export function lineText(line: StatusLine): string {
  return line.parts.map((p, i) => (i === 0 ? '' : p.joiner) + p.text).join('') + (line.opens === 'help' ? ' ›' : '')
}

/** The same line without its spare parts; null when it has none. */
export function shorterLine(line: StatusLine): StatusLine | null {
  if (!line.parts.some((p) => p.spare)) return null
  return { ...line, parts: line.parts.filter((p) => !p.spare) }
}

/** The device's kind in one word, as the iPhone's ControlFeedback.kind. */
export function deviceKind(row: Pick<ControlFeedback, 'kind'>): string {
  switch (row.kind) {
    case 'battery': return 'battery'
    case 'ev':
    case 'v2x_charger': return 'charger'
    case 'pv': return 'solar'
    default: return 'device'
  }
}

// ---------- the facts, from the store ----------

/** What the line reads off the site store. SiteStore has this shape. */
export interface SiteView {
  session: Pick<SessionState, 'phase' | 'fields' | 'boot' | 'dispatchBlockedBy' | 'sources' | 'modes' | 'box' | 'heardFromBox' | 'busy'>
  /** How the readings on screen reach the phone; a carrier only once it delivered one. */
  carrier: CarrierState
  srcState: SourceState
  connectionWaitMs: number
  ageMs: number
  lastFrameAtMs: number | null
  cachedAtMs: number | null
  modeReceipt: Receipt | null
}

export interface PhoneView {
  /** The public demo: readings simulated on this phone. */
  demo: boolean
  /** The phone has a network at all. */
  online: boolean
  /** The app gave up connecting and holds a sentence of help. */
  noCarrier: boolean
  /** Core's warnings and alarms, while an answer is current. */
  attention?: ControlFeedback[]
  /** The wall clock, so a test can hold it still. */
  nowMs?: number
}

/** How long a wait counts as reaching. Past it the line says it cannot
 *  reach the box, as the iPhone's band does after 20 s. */
export const REACHING_FOR_MS = 20_000

const CONNECTED: ReadonlySet<CarrierState> = new Set(['relay', 'webrtc', 'tunnel', 'cloud'])

/** The band's tone: live, connected but stale, still reaching, turned
 *  away by a full relay, or lost. */
export function freshnessTone(site: SiteView, noCarrier: boolean): 'live' | 'stale' | 'reaching' | 'busy' | 'lost' {
  const phase = site.session.phase
  if (CONNECTED.has(site.carrier)) return site.srcState === 'live' ? 'live' : 'stale'
  const reaching = !noCarrier && ['idle', 'handshaking', 'subscribing', 'failed', 'booting'].includes(phase)
  // The relay serves as many phones for this home as it can. Said for as
  // long as it lasts, since waiting longer does not make it a fault.
  if (reaching && site.session.busy) return 'busy'
  const longWait = reaching && phase !== 'booting' && site.connectionWaitMs >= REACHING_FOR_MS
  return reaching && !longWait ? 'reaching' : 'lost'
}

/** Frames arrive now over a carrier, and every source on screen answers. */
export function isLive(site: SiteView): boolean {
  return site.session.phase === 'streaming' && CONNECTED.has(site.carrier) && site.srcState === 'live'
}

export function statusFacts(site: SiteView, phone: PhoneView): Facts {
  const s = site.session
  const live = isLive(site)
  let reach: Reach
  if (phone.demo) {
    // Lit while the simulated stream runs, hollow once it has gone quiet.
    const quiet = !live && (site.srcState === 'lagging' || site.srcState === 'stale' || site.srcState === 'down')
    reach = s.phase === 'streaming' ? (quiet ? 'demoQuiet' : 'demo') : 'connecting'
  } else if (s.phase === 'terminated') reach = 'ended'
  else if (s.phase === 'booting') reach = 'starting'
  else if (live) reach = 'live'
  else {
    const tone = freshnessTone(site, phone.noCarrier)
    reach = tone === 'live' || tone === 'stale' ? 'settled' : tone === 'reaching' ? 'connecting' : tone === 'busy' ? 'busy' : phone.online ? 'cantReach' : 'offline'
  }
  let asOfMs: number | null = null
  if (reach !== 'live' && reach !== 'demo' && s.fields.size > 0) {
    // The oldest reading on screen, which holds still while the clock moves.
    asOfMs = Number.isFinite(site.ageMs)
      ? (phone.nowMs ?? Date.now()) - site.ageMs
      : site.lastFrameAtMs ?? site.cachedAtMs
  }
  return {
    reach,
    bootPct: s.boot?.pct ?? null,
    control: controlOf(site, phone.attention ?? []),
    receipt: site.modeReceipt,
    asOfMs,
    zone: s.box?.tz ?? null,
  }
}

export function controlOf(site: SiteView, attention: ControlFeedback[]): Control {
  const s = site.session
  if (s.fields.size === 0 && !s.heardFromBox) return { kind: 'unknown' }
  if (s.dispatchBlockedBy.length > 0) return { kind: 'paused' }
  const quiet = [...s.sources.values()].filter((src) => src.state === 'stale' || src.state === 'down').length
  if (quiet > 0) return { kind: 'quiet', count: quiet }
  // What the stream cannot say: a device that does not do what it was told.
  if (attention.length > 0) return { kind: 'attention', rows: attention }
  const index = s.fields.get(FID.MODE)
  const mode = index === undefined ? undefined : s.modes[index]?.key
  if (mode && !mode.startsWith('planner_')) return { kind: 'you' }
  return { kind: 'ftw' }
}

// ---------- words ----------

/** "45 %", with the iPhone's narrow space before the sign. */
export function percent(n: number): string {
  return `${Math.round(n)} %`
}

/** The household's zone, when the box names a real one; else the phone's. */
export function householdZone(tz: string | null | undefined): string | undefined {
  if (!tz || tz === 'Local') return undefined
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz })
    return tz
  } catch {
    return undefined
  }
}

/** "14:05", always 24-hour, on the household's clock. */
export function clock(ms: number, zone?: string | null): string {
  const timeZone = householdZone(zone)
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(timeZone ? { timeZone } : {}),
  }).format(ms)
}

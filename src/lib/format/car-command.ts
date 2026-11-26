/* One command from the car page, followed from tap to outcome, and the words
 * of the charging controls. The iPhone's EVText.Step, its outcome and
 * receipt, EVText.refusal, CarText.refusal and ChargeText.
 *
 * The page shows the intent at once and a result only once the box has
 * confirmed it: SENT on the send, ACCEPTED on `cmd.ack`, MEASURED when lane 0
 * shows the car doing what was asked, CONFIRMED on `cmd.result`.
 */

import { chargeCurrent, ampsToWatts, isPaused, type Loadpoint } from './ev'
import { holdStatus, power } from './car'
import { ALL_SLOTS, DRAWING_W, UNMEASURED_SLOTS, receiptLog, type ReceiptLog } from './receipt-log'
import { percent } from '$lib/state/status-line'
import type { CmdResult } from '$lib/protocol/messages'
import { CommandError } from '$lib/protocol/session'

export type Ask =
  | { kind: 'level'; pct: number }
  | { kind: 'chargeNow' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'surplusOnly'; on: boolean }
  | { kind: 'boost'; on: boolean }

export type Result =
  /** The box did it, and read back what it now holds. */
  | { kind: 'applied'; observed: number | null }
  /** Something else changed it first; the box holds `observed`. */
  | { kind: 'superseded'; observed: number | null }
  /** Taken, not confirmed. Neither a failure nor a success. */
  | { kind: 'unconfirmed'; note: string | null }
  /** Refused, or never arrived. The reason is ready to show. */
  | { kind: 'refused'; why: string }

export interface Step {
  ask: Ask
  /** The box said it has the intent (`cmd.ack`). */
  acked: boolean
  /** After that, lane 0 showed the car doing what was asked. Never for a level. */
  measured: boolean
  result: Result | null
}

export function step(ask: Ask): Step {
  return { ask, acked: false, measured: false, result: null }
}

export type Tone = 'working' | 'done' | 'warning' | 'failed'

/** Whether lane 0 can show it done: the car drawing or still. */
export function measurable(ask: Ask): boolean {
  return ask.kind === 'chargeNow' || ask.kind === 'pause' || ask.kind === 'resume'
}

export function stepTone(s: Step): Tone {
  switch (s.result?.kind) {
    case undefined: return 'working'
    case 'applied': return 'done'
    case 'superseded': case 'unconfirmed': return 'warning'
    case 'refused': return 'failed'
  }
}

/** The receipt log for one command. A level, the solar switch and the battery have no MEASURED. */
export function stepReceipt(s: Step, lp: Loadpoint | null): ReceiptLog {
  return receiptLog({
    accepted: s.acked,
    measured: s.measured,
    confirmed: s.result?.kind === 'applied',
    refused: s.result?.kind === 'refused' ? s.result.why : s.result?.kind === 'superseded' ? stepText(s, lp) : null,
    slots: measurable(s.ask) ? ALL_SLOTS : UNMEASURED_SLOTS,
  })
}

/** The one sentence under the receipt. */
export function stepText(s: Step, lp: Loadpoint | null): string {
  const r = s.result
  if (r?.kind === 'refused') return r.why
  const a = s.ask
  switch (a.kind) {
    case 'level': {
      const pct = percent(a.pct)
      if (!r) return s.acked ? `FTW received ${pct}.` : `Sending ${pct} to FTW…`
      if (r.kind === 'applied') return `FTW now plans from ${percent(r.observed !== null ? r.observed * 100 : a.pct)}.`
      if (r.kind === 'superseded') return `FTW kept ${r.observed !== null ? percent(r.observed * 100) : '—'}. A newer level came first.`
      return r.note ?? `FTW received ${pct} but has not confirmed it yet.`
    }
    case 'surplusOnly': case 'boost':
      if (!r) return s.acked ? 'FTW received it.' : 'Sending to FTW…'
      if (r.kind === 'unconfirmed') return r.note ?? 'FTW received it but has not confirmed the result yet.'
      if (r.kind === 'superseded') {
        if (a.kind === 'boost' && a.on && r.observed === 0) {
          const why = lp?.boostStopReason ? boostStopped(lp.boostStopReason) : null
          return why ? `It stopped at once because ${why}.` : 'It stopped at once. Try again.'
        }
        return 'Something else changed it first. Try again.'
      }
      if (a.kind === 'surplusOnly') return a.on ? 'Saved. The car charges only from spare solar.' : 'Saved. FTW may buy power to reach the goal.'
      return a.on ? 'The home battery may now charge the car.' : 'Stopped. The home battery keeps its power.'
    default:
      if (!r) {
        if (s.acked) return 'FTW received it.'
        return a.kind === 'pause' ? 'Sending Pause…' : a.kind === 'resume' ? 'Sending Back to the plan…' : 'Sending Charge now…'
      }
      if (r.kind === 'superseded') return 'Something else changed charging first. Try again.'
      if (r.kind === 'unconfirmed') return r.note ?? 'FTW received it but has not confirmed the result yet.'
      if (a.kind === 'resume') return 'Back to the plan. FTW decides when to charge.'
      if (a.kind === 'pause') {
        return lp?.manualActive && lp.powerW >= 100 ? 'Pause sent. Waiting for the charger to stop.' : 'Paused. The car will not charge until you choose.'
      }
      // The box holds Charge now; the charger's own account says whether the car takes it.
      if (!lp || !lp.manualActive || isPaused(lp)) return 'FTW started charging. Waiting for the car to draw power.'
      if (lp.powerW >= 100) return `Charging at ${power(lp.powerW)}. The plan waits until you go back to it.`
      return ['not_drawing', 'stalled', 'limited', 'unavailable'].includes(String(lp.manual?.state)) ? holdStatus(lp) : 'FTW started charging. Waiting for the car to draw power.'
  }
}

/** Whether lane 0's car power is what the command asked for. */
export function measuresAsk(ask: Ask, evW: number, planCharges: boolean): boolean {
  const drawing = evW > DRAWING_W
  switch (ask.kind) {
    case 'chargeNow': return drawing
    case 'pause': return !drawing
    case 'resume': return drawing === planCharges
    default: return false
  }
}

// ---------- refusals ----------

/** Why a command did not happen, from the box's stable code. */
export function refusal(r: CmdResult): string {
  if (r.state === 'expired') return 'That took too long to reach FTW. Try again.'
  switch (r.error?.code) {
    case 'E_UNAVAILABLE':
      switch (r.error.args?.['reason']) {
        case 'unplugged': return 'Plug the car in first. FTW takes a level only while the car is plugged in.'
        case 'persistence_unconfirmed': return 'FTW received it but could not save it for a restart.'
        default: return 'FTW cannot reach the charger right now. Try again shortly.'
      }
    case 'E_PRECONDITION': case 'E_CONFLICT': return 'Something changed at home while this was sending. Try again.'
    case 'E_SCOPE_DENIED': case 'E_GRANT_REVOKED': return "Only the home's owner can control charging."
    case 'E_CMD_EXPIRED': return 'That took too long to reach FTW. Try again.'
    case 'E_BOOTING': return 'FTW is starting. Give it a minute.'
    case 'E_UNKNOWN_OP': return 'Your box cannot do this yet. It may need an update.'
    default: return 'That did not go through. Try again.'
  }
}

/** What a refused car op means for the person. */
export function carRefusal(r: CmdResult): string {
  const reason = r.error?.args?.['reason']
  switch (r.error?.code) {
    case 'E_NOT_FOUND': return reason === 'charger' ? 'FTW no longer has that charger.' : 'FTW no longer has this car.'
    case 'E_PRECONDITION':
      return reason === 'session' ? 'That plug-in has ended.' : reason === 'elsewhere' ? 'That car is on another charger.' : 'FTW could not take that.'
    case 'E_UNAVAILABLE':
      if (r.error.args?.['subsystem'] === 'cars') return 'Your box does not keep cars yet. It may need an update.'
      return refusal(r)
    case 'E_DUPLICATE': return 'Another car already has that VIN or tag.'
    case 'E_CAP_EXCEEDED': return 'FTW keeps at most 32 cars.'
    default: return refusal(r)
  }
}

/** Why a command never reached an answer. */
export function failure(err: unknown): string {
  if (err instanceof CommandError) return err.code === 'E_NO_ACK' ? 'Did not reach FTW. Try again.' : 'That did not go through. Try again.'
  if (err instanceof Error && (err.message === 'no carrier' || err.message === 'carrier closed')) {
    return 'Not connected to FTW right now. Try again when the connection is back.'
  }
  return 'That did not go through. Try again.'
}

// ---------- the charging controls ----------

/** "10 A · 6.9 kW": Charge now's speed, never above the ceiling the box declared. */
export function speedText(lp: Loadpoint, amps: number): string {
  return `${amps} A · ${power(ampsToWatts(lp, amps))}`
}

/** The speed's range, as the box page offers it. */
export const speedRange = chargeCurrent

/** What the home battery keeps: 5 % at the least, the floor Core takes. */
export const RESERVE_MIN = 5
export const RESERVE_MAX = 95
export const RESERVE_START = 30

export function reserveStep(pct: number, up: boolean): number {
  return Math.min(RESERVE_MAX, Math.max(RESERVE_MIN, pct + (up ? 5 : -5)))
}

/** How long, in seconds: Core takes a minute to four hours. */
export const DURATIONS = [1_800, 3_600, 7_200, 14_400] as const
export const DURATION_START = 3_600

/** "30 min", "1 h", "2 h", "4 h". */
export function durationText(s: number): string {
  return s < 3_600 ? `${s / 60} min` : `${s / 3_600} h`
}

/** What is left of a boost in whole minutes: "52 min", "1 h 5 min", never less than one. */
export function timeLeft(untilMs: number, nowMs: number): string {
  const min = Math.max(1, Math.floor((untilMs - nowMs) / 60_000))
  if (min < 60) return `${min} min`
  return min % 60 === 0 ? `${min / 60} h` : `${Math.floor(min / 60)} h ${min % 60} min`
}

const STOPPED: Record<string, string> = {
  cancelled: 'you stopped it',
  expired: 'its time was up',
  vehicle_unplugged: 'the car was unplugged',
  ev_target_reached: 'the car reached its level',
  departure_reached: "the car's departure time came",
  surplus_only: 'Only spare solar was on',
  site_safety_block: 'the electricity meter stopped reporting',
  loadpoint_driver_unavailable: 'the charger stopped reporting',
  battery_unavailable: 'the home battery stopped reporting',
  battery_reserve_reached: 'the home battery reached what it keeps',
  battery_hold: 'the battery was held at a fixed power',
  core_mode: "the home's mode does not allow it",
  fuse_safety_block: 'the main fuse was at its limit',
  import_limit_block: "the hour's import limit was reached",
  restart_lease_invalid: 'FTW restarted and could not keep it safely',
}

/** Why Core ended a boost, as the end of "Last time it stopped because …". */
export function boostStopped(reason: string): string | null {
  return STOPPED[reason] ?? null
}

const REFUSED: Record<string, string> = {
  battery_reserve_reached: 'The home battery is too low: it is at or under what it keeps.',
  vehicle_unplugged: 'The car is not plugged in.',
  surplus_only: 'Only spare solar is on, so the home battery waits.',
  core_mode: "The home's mode does not let the battery charge the car.",
  battery_hold: 'The home battery is held at a fixed power.',
  site_safety_block: 'The electricity meter is not reporting.',
  loadpoint_driver_unavailable: 'The charger is not reporting.',
  battery_unavailable: 'The home battery is not reporting.',
}

/** The line under the battery while no receipt stands: why Start rests, else why it stopped last, else when FTW stops it. */
export function batteryHint(lp: Loadpoint, surplusOnly: boolean): { text: string; blocks: boolean } {
  if (!lp.boostActive && surplusOnly) return { text: 'Turn off Only spare solar to use the home battery.', blocks: true }
  if (!lp.boostActive && lp.boostStopReason) {
    const why = boostStopped(lp.boostStopReason)
    return { text: why ? `Last time it stopped because ${why}.` : 'Last time it stopped.', blocks: false }
  }
  return { text: 'Stops at the reserve, at the end of the time or when unplugged.', blocks: false }
}

/** A boost's own refusals before the door's. */
export function boostRefusal(r: CmdResult): string {
  const e = r.error
  if (r.state !== 'expired' && e?.code === 'E_UNAVAILABLE' && e.args?.['op'] === 'loadpoint.boost') {
    const reason = e.args?.['reason']
    return (typeof reason === 'string' && REFUSED[reason]) || 'The home battery cannot charge the car right now.'
  }
  if (e?.code === 'E_UNKNOWN_OP' && e.args?.['arg'] === 'lease') return 'FTW refused that time and level. Try others.'
  return refusal(r)
}

/** A solar choice the box could not keep leaves the old one. */
export function surplusRefusal(r: CmdResult): string {
  if (r.state !== 'expired' && r.error?.code === 'E_UNAVAILABLE' && r.error.args?.['op'] === 'loadpoint.surplus_only.set') {
    return 'Not saved. Your earlier choice stands. Try again.'
  }
  return carRefusal(r)
}

// ---------- the bar ----------

export type HoldChoice = 'plan' | 'chargeNow' | 'pause'

export const HOLD_CHOICES: readonly { choice: HoldChoice; title: string }[] = [
  { choice: 'plan', title: 'Plan' },
  { choice: 'chargeNow', title: 'Charge now' },
  { choice: 'pause', title: 'Pause' },
]

/** What the bar marks as chosen, or none while the box waits for the owner to choose. */
export function holdChoice(lp: Loadpoint): HoldChoice | null {
  if (lp.manualRestoreUnconfirmed) return null
  if (isPaused(lp)) return 'pause'
  return lp.manualActive ? 'chargeNow' : 'plan'
}

/**
 * Whether a tap sends a command. The chosen one sends nothing, except Charge
 * now while the car draws nothing: a person who presses it wants the car
 * charging and must see the box answer (xorath, 6 Nov 2026).
 */
export function tapSends(choice: HoldChoice, lp: Loadpoint): boolean {
  if (holdChoice(lp) !== choice) return true
  return choice === 'chargeNow' && lp.powerW <= DRAWING_W
}

/** The ask a choice sends. */
export function askFor(choice: HoldChoice): Ask {
  return choice === 'plan' ? { kind: 'resume' } : { kind: choice }
}

/** The choice a hold ask is on its way to. */
export function choiceOf(ask: Ask): HoldChoice | null {
  switch (ask.kind) {
    case 'chargeNow': return 'chargeNow'
    case 'pause': return 'pause'
    case 'resume': return 'plan'
    default: return null
  }
}

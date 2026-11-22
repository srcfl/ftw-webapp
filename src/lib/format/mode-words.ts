/* How the home is run, in words: each mode's name and help, the planning
 * style's scale, and the receipt of a change on its way to the box.
 *
 * The iPhone's `ModeWords` and the words of its `ModeModel`. The registry's
 * keys get this app's own wording, short enough for a row; a mode this app
 * has never heard of keeps the box's own label, because the box is the
 * authority on what exists.
 */

import type { ModeInfo } from '$lib/protocol/messages'
import { PLAN_STYLES } from './plan-prefs'

const NAMES: Record<string, string> = {
  planner_passive_arbitrage: 'Plan',
  planner_arbitrage: 'Plan, selling too',
  planner_self: 'Plan for own use',
  planner_cheap: 'Plan for cheap hours',
  self_consumption: 'Own use',
  peak_shaving: 'Peak shaving',
  charge: 'Charge the battery',
  idle: 'Stop batteries',
}

const HELPS: Record<string, string> = {
  planner_passive_arbitrage: 'Charges when cheap, covers the home when dear, and never sells from the battery.',
  planner_arbitrage: 'Like Plan, and also sells from the battery when the price is high enough.',
  self_consumption: 'The battery takes spare solar and covers the home as it happens.',
  peak_shaving: 'The battery holds what the home buys under the peak limit.',
  charge: 'Charges the battery full whatever the price.',
  idle: 'Every battery holds at 0 W. Fuse protection and car charging carry on.',
}

/** "Own use", or the box's own label for a mode this app does not know. */
export function modeName(key: string | null | undefined, boxLabel?: string | null): string {
  if (!key) return '—'
  return NAMES[key] ?? boxLabel ?? key
}

export function modeHelp(info: Pick<ModeInfo, 'key' | 'tooltip'> | null | undefined): string {
  if (!info) return ''
  return HELPS[info.key] ?? info.tooltip
}

/** A mode the planner drives, rather than a manual fallback. */
export function isPlan(key: string | null | undefined): boolean {
  return key?.startsWith('planner_') ?? false
}

// ---- The style's scale ------------------------------------------------------

/** The stop nearest a place along the scale, 0 at very careful and 1 at very bold. */
export function styleStop(fraction: number): number {
  if (!Number.isFinite(fraction)) return 2
  return Math.min(PLAN_STYLES.length - 1, Math.max(0, Math.round(fraction * (PLAN_STYLES.length - 1))))
}

/** Where a stop sits along the scale, 0 to 1. */
export function styleFraction(stop: number): number {
  return Math.min(PLAN_STYLES.length - 1, Math.max(0, stop)) / (PLAN_STYLES.length - 1)
}

// ---- A change, followed -------------------------------------------------------

export type Ask =
  | { kind: 'mode'; mode: string }
  | { kind: 'style'; k: number }
  | { kind: 'export'; on: boolean }

/** What the box did with a change. A refusal carries its reason, ready to show. */
export type Result = 'applied' | 'superseded' | 'unconfirmed' | { refused: string }

export interface Change {
  ask: Ask
  /** The box has it (`cmd.ack`). */
  acked: boolean
  result: Result | null
}

export type Mark = 'done' | 'active' | 'waiting' | 'failed'

/** The receipt as the iPhone draws one: three marks and a sentence. */
export interface Receipt {
  sent: Mark
  received: Mark
  done: Mark
  text: string
  tone: 'working' | 'done' | 'warning' | 'failed'
}

export const RECEIPT_WORDS = {
  sent: 'Sent',
  received: 'Received',
  done: 'Done',
  sendingMode: 'Sending %@ to your box…',
  switching: 'Your box has it. Switching to %@…',
  sending: 'Sending to your box…',
  planning: 'Your box has it. Planning again…',
  runs: 'Your box now runs %@.',
  style: 'The planning style is now %@.',
  sells: 'The battery may now sell when it pays.',
  noSale: 'The battery no longer sells to the grid.',
  superseded: 'Something else changed the mode first. Have a look and try again.',
  unconfirmed: 'Your box took it but has not confirmed it yet.',
  waitingForBox: 'Waiting for your box. You can choose when it answers.',
} as const

const fill = (template: string, value: string) => template.replace('%@', value)

/**
 * The receipt of `change`. `name` names a mode; `doubt` is true while a
 * change the box took and never confirmed still differs from what it reports.
 */
export function receipt(change: Change, name: (key: string) => string, doubt: boolean): Receipt {
  const { ask, acked, result } = change
  if (result === null) {
    const text = ask.kind === 'mode'
      ? fill(acked ? RECEIPT_WORDS.switching : RECEIPT_WORDS.sendingMode, name(ask.mode))
      : acked ? RECEIPT_WORDS.planning : RECEIPT_WORDS.sending
    return { sent: 'done', received: acked ? 'done' : 'active', done: acked ? 'active' : 'waiting', text, tone: 'working' }
  }
  if (result === 'applied' || (result === 'unconfirmed' && !doubt)) {
    const text = ask.kind === 'mode'
      ? fill(RECEIPT_WORDS.runs, name(ask.mode))
      : ask.kind === 'style'
        ? fill(RECEIPT_WORDS.style, styleName(ask.k))
        : ask.on ? RECEIPT_WORDS.sells : RECEIPT_WORDS.noSale
    return { sent: 'done', received: 'done', done: 'done', text, tone: 'done' }
  }
  if (result === 'superseded') return { sent: 'done', received: 'done', done: 'failed', text: RECEIPT_WORDS.superseded, tone: 'warning' }
  if (result === 'unconfirmed') return { sent: 'done', received: 'done', done: 'waiting', text: RECEIPT_WORDS.unconfirmed, tone: 'warning' }
  return { sent: 'done', received: acked ? 'done' : 'failed', done: 'failed', text: result.refused, tone: 'failed' }
}

/** The style nearest a margin, by name. */
function styleName(k: number): string {
  let best: (typeof PLAN_STYLES)[number] = PLAN_STYLES[2]
  for (const s of PLAN_STYLES) if (Math.abs(s.k - k) < Math.abs(best.k - k)) best = s
  return best.name
}

/** Why the box refused, in a sentence. The box sends codes; this app owns the prose. */
export function refusal(state: string, code: string | undefined): string {
  if (state === 'expired') return 'That took too long to reach your box. Try again.'
  switch (code) {
    case 'E_PRECONDITION':
    case 'E_CONFLICT':
      return 'Something changed at home while this was sending. Try again.'
    case 'E_SCOPE_DENIED':
    case 'E_GRANT_REVOKED':
      return "Only the home's owner can change how it runs."
    case 'E_CMD_EXPIRED':
      return 'That took too long to reach your box. Try again.'
    case 'E_BOOTING':
      return 'Your box is starting. Give it a minute.'
    case 'E_UNKNOWN_OP':
      return 'Your box cannot do this yet. It may need an update.'
    default:
      return 'Your box did not change the mode. Nothing else changed.'
  }
}

/** A change that never got an answer. */
export function failure(code: string | undefined): string {
  if (code === 'E_NO_ACK') return 'That did not reach your box. Try again.'
  return 'That did not go through. Try again.'
}

/** "Plan · Balanced", or a manual mode's name. Null while no mode is known. */
export function modeLabel(key: string | null | undefined, boxLabel: string | null | undefined, safetyK: number | null): string | null {
  if (!key) return null
  if (isPlan(key) && safetyK !== null) return `Plan · ${styleName(safetyK)}`
  return modeName(key, boxLabel)
}

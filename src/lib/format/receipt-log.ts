/* How far the box has confirmed one car command, as the receipt log
 * `SENT ▸ ACCEPTED ▸ MEASURED ▸ CONFIRMED`: reserved slots, each lit only on
 * its own evidence. The iPhone's ReceiptLog.
 *
 * - SENT: this phone sent the command.
 * - ACCEPTED: the box has it (`cmd.ack`).
 * - MEASURED: once the box has it, lane 0 shows the car doing what was asked.
 * - CONFIRMED: the box did it (`cmd.result`).
 *
 * The slots light in the order their evidence comes, not the order they are
 * written: the box often confirms before the car draws. A refusal takes the
 * last slot with the box's reason.
 */

export type Slot = 'sent' | 'accepted' | 'measured' | 'confirmed'

export const ALL_SLOTS: readonly Slot[] = ['sent', 'accepted', 'measured', 'confirmed']

/** A level, the solar switch and the battery: lane 0 cannot show them done. */
export const UNMEASURED_SLOTS: readonly Slot[] = ['sent', 'accepted', 'confirmed']

export interface ReceiptLog {
  sent: boolean
  accepted: boolean
  measured: boolean
  confirmed: boolean
  /** The box's reason, ready to show. Set, it takes the last slot. */
  refused: string | null
  slots: readonly Slot[]
}

export function receiptLog(r: Partial<ReceiptLog> = {}): ReceiptLog {
  return {
    sent: r.sent ?? true,
    accepted: r.accepted ?? false,
    measured: r.measured ?? false,
    confirmed: r.confirmed ?? false,
    refused: r.refused ?? null,
    slots: r.slots ?? ALL_SLOTS,
  }
}

/** Above this the car draws power: the threshold Now uses for a beam. */
export const DRAWING_W = 42

/** Whether lane 0's car power is evidence that the car draws. */
export function measures(evW: number | null | undefined, live: boolean): boolean {
  return live && typeof evW === 'number' && evW > DRAWING_W
}

export function lit(r: ReceiptLog, slot: Slot): boolean {
  return slot === 'confirmed' ? r.confirmed && r.refused === null : r[slot]
}

export interface Mark {
  slot: Slot
  /** Padded to the width its slot reserves. */
  text: string
  state: 'waiting' | 'lit' | 'refused'
}

const WORDS: Record<Slot, string> = { sent: 'SENT', accepted: 'ACCEPTED', measured: 'MEASURED', confirmed: 'CONFIRMED' }
export const REFUSED = 'REFUSED'
export const ARROW = ' ▸ '

/** A word padded to its slot's width. The last slot holds CONFIRMED or REFUSED. */
function reserved(slot: Slot, text: string): string {
  const width = slot === 'confirmed' ? Math.max(WORDS.confirmed.length, REFUSED.length) : text.length
  return text.padEnd(width, ' ')
}

/** The slots as the line shows them; a slot that lights never moves another. */
export function marks(r: ReceiptLog): Mark[] {
  return r.slots.map((slot) =>
    slot === 'confirmed' && r.refused !== null
      ? { slot, text: reserved(slot, REFUSED), state: 'refused' }
      : { slot, text: reserved(slot, WORDS[slot]), state: lit(r, slot) ? 'lit' : 'waiting' }
  )
}

/** The whole line as plain text, for a screen reader and a test. */
export function receiptLine(r: ReceiptLog): string {
  return marks(r).map((m) => m.text.trim()).join(ARROW)
}

/* Which price the app shows: with or without the grid fee and tax, with or
 * without VAT.
 *
 * The iPhone's `PriceShown` (Fredrik, 1 Nov 2026: he wants it without grid
 * fees, and wants to know whether it is with or without VAT). The box sends
 * the spot price (no fee, no VAT), the total it bills (fee, tax and VAT) and
 * the rate it taxed at, `vatPermille`, so either can be shown with or
 * without VAT. A box that does not say its rate gets the price the app has,
 * and the label says which: a price is never shown under the wrong name.
 */

import type { PriceSlot, Prices } from '$lib/protocol/messages'

/** The two switches. Both on until someone changes them. */
export interface PriceChoice {
  /** With the grid fee and energy tax: the total, not the spot price. */
  fees: boolean
  vat: boolean
}

export const DEFAULT_CHOICE: PriceChoice = { fees: true, vat: true }

/** What is shown, which the label names. */
export type PriceKind = 'totalWithVAT' | 'totalWithoutVAT' | 'spotWithVAT' | 'spotWithoutVAT'

const known = (permille: number | null | undefined): permille is number =>
  typeof permille === 'number' && Number.isFinite(permille)

/** What a choice can show at the box's rate: without one, the total keeps
 *  its VAT and the spot price goes without. Zero is a rate. */
export function priceKind(choice: PriceChoice, vatPermille: number | null | undefined): PriceKind {
  if (choice.fees) return choice.vat || !known(vatPermille) ? 'totalWithVAT' : 'totalWithoutVAT'
  return choice.vat && known(vatPermille) ? 'spotWithVAT' : 'spotWithoutVAT'
}

/** The price shown for one slot, in minor units per kWh. */
export function shownMinor(slot: PriceSlot, choice: PriceChoice, vatPermille: number | null | undefined): number {
  const rate = 1 + (known(vatPermille) ? vatPermille : 0) / 1000
  switch (priceKind(choice, vatPermille)) {
    case 'totalWithVAT': return slot.totalMinor
    case 'totalWithoutVAT': return slot.totalMinor / rate
    case 'spotWithVAT': return slot.spotMinor * rate
    case 'spotWithoutVAT': return slot.spotMinor
  }
}

/** The slots with the shown price in `totalMinor`, so every chart that draws
 *  the total draws what this device chose. The default leaves them as sent. */
export function applyChoice(slots: readonly PriceSlot[], choice: PriceChoice, vatPermille: number | null | undefined): readonly PriceSlot[] {
  if (priceKind(choice, vatPermille) === 'totalWithVAT') return slots
  return slots.map((s) => ({ ...s, totalMinor: shownMinor(s, choice, vatPermille) }))
}

/** The same for a whole answer. */
export function choosePrices(prices: Prices, choice: PriceChoice): Prices {
  const slots = applyChoice(prices.slots, choice, prices.vatPermille)
  return slots === prices.slots ? prices : { ...prices, slots: [...slots] }
}

/** "SPOT INCL. VAT", over a chart. */
export const PRICE_LABEL: Readonly<Record<PriceKind, string>> = {
  totalWithVAT: 'TOTAL INCL. VAT',
  totalWithoutVAT: 'TOTAL EXCL. VAT',
  spotWithVAT: 'SPOT INCL. VAT',
  spotWithoutVAT: 'SPOT EXCL. VAT',
}

/** The choice in Settings and over the price's chart. */
export const PRICE_SHOWN_WORDS = {
  title: 'Price shown',
  fees: 'With grid fee and tax',
  vat: 'With VAT',
  unsaid: 'Your box does not say its VAT rate yet, so FTW shows the price it has and says which.',
} as const

/** What the box's rate is, as far as this app has heard: undefined before
 *  any price answer, null when the box does not send one. */
export type HeardVat = number | null | undefined

/**
 * What Settings names, and whether to say the box keeps its rate to itself.
 * Before the box's prices are read the label names the choice; once they
 * are, it names what they allow.
 */
export function settingsLabel(choice: PriceChoice, heard: HeardVat): { label: string; unsaid: boolean } {
  const kind = priceKind(choice, heard === undefined ? 0 : heard)
  return { label: PRICE_LABEL[kind], unsaid: heard === null && kind !== priceKind(choice, 250) }
}

// ---- What a total holds ------------------------------------------------------

/** What the box's total holds besides the market price. */
export type Included = 'gridFeeAndVAT' | 'vat' | 'gridFee' | 'spotOnly' | 'surcharges'

export const INCLUDED_WORDS: Readonly<Record<Included, string>> = {
  gridFeeAndVAT: 'incl. grid fee and VAT',
  vat: 'incl. VAT',
  gridFee: 'incl. grid fee',
  spotOnly: 'spot price only',
  surcharges: 'incl. surcharges',
}

/**
 * What the total holds, read off the two figures: Core charges
 * (spot + grid fee) × (1 + VAT), so a line through spot against total has
 * the VAT in its slope and the fee where it crosses. A market that barely
 * moved cannot tell a fee from a percentage.
 */
export function includedIn(slots: readonly PriceSlot[]): Included {
  if (slots.length === 0 || !slots.some((s) => Math.abs(s.totalMinor - s.spotMinor) >= 1)) return 'spotOnly'
  const spots = slots.map((s) => s.spotMinor)
  if (Math.max(...spots) - Math.min(...spots) < 4) return 'surcharges'
  const n = slots.length
  const mx = spots.reduce((a, b) => a + b, 0) / n
  const my = slots.reduce((a, s) => a + s.totalMinor, 0) / n
  let sxx = 0, sxy = 0
  for (const s of slots) {
    sxx += (s.spotMinor - mx) * (s.spotMinor - mx)
    sxy += (s.spotMinor - mx) * (s.totalMinor - my)
  }
  const slope = sxy / sxx
  if (!Number.isFinite(slope) || slope <= 0) return 'surcharges'
  const fee = (my - slope * mx) / slope >= 1
  const vat = slope > 1.03
  return fee ? (vat ? 'gridFeeAndVAT' : 'gridFee') : vat ? 'vat' : 'surcharges'
}

/** What a price of `kind` holds, in words: named by the choice, or for the
 *  total with VAT read off the box's own numbers. */
export function includedWords(kind: PriceKind, slots: readonly PriceSlot[]): string {
  switch (kind) {
    case 'totalWithVAT': return INCLUDED_WORDS[includedIn(slots)]
    case 'totalWithoutVAT': return INCLUDED_WORDS.gridFee
    case 'spotWithVAT': return INCLUDED_WORDS.vat
    case 'spotWithoutVAT': return INCLUDED_WORDS.spotOnly
  }
}

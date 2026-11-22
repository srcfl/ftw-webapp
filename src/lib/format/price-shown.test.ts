import { describe, expect, it } from 'vitest'
import type { PriceSlot, Prices } from '$lib/protocol/messages'
import {
  INCLUDED_WORDS, PRICE_LABEL, applyChoice, choosePrices, includedIn, includedWords, priceKind, settingsLabel, shownMinor,
} from './price-shown'

/* The iPhone's PriceShownTests. The box's numbers are Erik's morning: a 462
 * öre total is 249 öre spot, 121 öre grid fee and tax, and 25 % VAT. */
const slot: PriceSlot = { startMs: 0, durationMs: 900_000, spotMinor: 249, totalMinor: 462 }
const prices: Prices = { zone: 'SE3', currency: 'SEK', slots: [slot], stale: false, vatPermille: 250 }

describe('PriceShown', () => {
  it('shows each choice at the box rate', () => {
    const shown = (fees: boolean, vat: boolean) => shownMinor(slot, { fees, vat }, 250)
    expect(shown(true, true)).toBe(462)
    expect(shown(true, false)).toBeCloseTo(369.6, 9)
    expect(shown(false, true)).toBeCloseTo(311.25, 9)
    expect(shown(false, false)).toBe(249)
  })

  /* A box that does not say its rate: the total keeps its VAT and the spot
   * price goes without, and the label says so. */
  it('says what is shown when the box keeps its rate to itself', () => {
    expect(priceKind({ fees: true, vat: false }, undefined)).toBe('totalWithVAT')
    expect(priceKind({ fees: true, vat: false }, null)).toBe('totalWithVAT')
    expect(priceKind({ fees: false, vat: true }, null)).toBe('spotWithoutVAT')
    expect(shownMinor(slot, { fees: false, vat: true }, null)).toBe(249)
    expect(PRICE_LABEL.spotWithoutVAT).toBe('SPOT EXCL. VAT')
    // Zero VAT is a rate, not a missing one.
    expect(priceKind({ fees: false, vat: true }, 0)).toBe('spotWithVAT')
  })

  /* The charts draw the total, so the choice goes into it; the default leaves
   * the answer as the box sent it. */
  it('puts the choice into the total', () => {
    expect(choosePrices(prices, { fees: true, vat: true })).toBe(prices)
    const spot = choosePrices(prices, { fees: false, vat: false })
    expect(spot.slots[0]!.totalMinor).toBe(249)
    expect(spot.slots[0]!.spotMinor).toBe(249)
    expect(spot.vatPermille).toBe(250)
    // The answer the box sent is not touched.
    expect(prices.slots[0]!.totalMinor).toBe(462)
    expect(applyChoice(prices.slots, { fees: true, vat: true }, 250)).toBe(prices.slots)
  })

  it('names in Settings what the box allows once its prices are read', () => {
    // Nothing read yet: the label names the choice.
    expect(settingsLabel({ fees: false, vat: true }, undefined)).toEqual({ label: 'SPOT INCL. VAT', unsaid: false })
    expect(settingsLabel({ fees: false, vat: true }, 250)).toEqual({ label: 'SPOT INCL. VAT', unsaid: false })
    // Read, with no rate: what is shown, and why.
    expect(settingsLabel({ fees: false, vat: true }, null)).toEqual({ label: 'SPOT EXCL. VAT', unsaid: true })
    // The choice it shows anyway needs no sentence.
    expect(settingsLabel({ fees: true, vat: true }, null)).toEqual({ label: 'TOTAL INCL. VAT', unsaid: false })
  })
})

describe('includedIn', () => {
  const HOUR = 3_600_000
  function core(spots: number[], fee: number, vat: number): PriceSlot[] {
    return spots.map((spot, i) => ({
      startMs: i * HOUR, durationMs: HOUR, spotMinor: Math.round(spot), totalMinor: Math.round((spot + fee) * (1 + vat / 100)),
    }))
  }

  it('reads what the total holds off the two figures', () => {
    const day = Array.from({ length: 24 }, (_, i) => 30 + 70 * Math.sin(i / 4) + i * 0.37)
    expect(includedIn(core(day, 45, 25))).toBe('gridFeeAndVAT')
    expect(includedIn(core(day, 0, 25))).toBe('vat')
    expect(includedIn(core(day, 45, 0))).toBe('gridFee')
    expect(includedIn(core(day, 0, 0))).toBe('spotOnly')
    // Cents move little over a day; the line still holds.
    const cents = Array.from({ length: 96 }, (_, i) => 6 + 4 * Math.sin(i / 12))
    expect(includedIn(core(cents, 3, 24))).toBe('gridFeeAndVAT')
    expect(includedIn(core(cents, 0, 24))).toBe('vat')
    // A flat market cannot tell a fee from a percentage.
    expect(includedIn(core(Array(24).fill(50), 45, 25))).toBe('surcharges')
    expect(INCLUDED_WORDS.gridFeeAndVAT).toBe('incl. grid fee and VAT')
    expect(INCLUDED_WORDS.spotOnly).toBe('spot price only')
  })

  it('names a chosen price by the choice', () => {
    expect(includedWords('spotWithoutVAT', [slot])).toBe('spot price only')
    expect(includedWords('totalWithoutVAT', [slot])).toBe('incl. grid fee')
    expect(includedWords('spotWithVAT', [slot])).toBe('incl. VAT')
  })
})

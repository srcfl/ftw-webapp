/* The price this device shows, as chosen in Settings or over the price's
 * chart: one choice for the whole app, kept on this device.
 *
 * The iPhone keeps it in the App Group's defaults; this keeps it in
 * localStorage under `ftw.price.fees` and `ftw.price.vat`. Blocked storage
 * reads as the default, the total with VAT, and a choice made there holds
 * until the app is closed.
 */

import type { Prices } from '$lib/protocol/messages'
import type { HeardVat, PriceChoice } from '$lib/format/price-shown'

export const FEES_KEY = 'ftw.price.fees'
export const VAT_KEY = 'ftw.price.vat'

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'false'
  } catch {
    return true
  }
}

function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, String(on))
  } catch {
    /* Blocked storage: the choice holds until the app is closed. */
  }
}

export class PriceShownStore {
  fees = $state(read(FEES_KEY))
  vat = $state(read(VAT_KEY))
  /** The box's VAT rate as its last price answer said it. */
  heardVat = $state<HeardVat>(undefined)

  get choice(): PriceChoice {
    return { fees: this.fees, vat: this.vat }
  }

  setFees(on: boolean): void {
    this.fees = on
    write(FEES_KEY, on)
  }

  setVat(on: boolean): void {
    this.vat = on
    write(VAT_KEY, on)
  }

  /** Note the rate a price answer carried, so Settings can name what it allows. */
  heard(prices: Prices): void {
    this.heardVat = typeof prices.vatPermille === 'number' ? prices.vatPermille : null
  }
}

export const priceShown = new PriceShownStore()

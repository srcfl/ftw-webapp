import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FEES_KEY, PriceShownStore, VAT_KEY } from './price-shown.svelte'

function stubStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

beforeEach(() => vi.stubGlobal('localStorage', stubStorage()))
afterEach(() => vi.unstubAllGlobals())

describe('PriceShownStore', () => {
  it('is the total with VAT until someone changes it', () => {
    const s = new PriceShownStore()
    expect(s.choice).toEqual({ fees: true, vat: true })
    expect(s.heardVat).toBeUndefined()
  })

  it('keeps a choice on this device', () => {
    new PriceShownStore().setFees(false)
    expect(localStorage.getItem(FEES_KEY)).toBe('false')
    const again = new PriceShownStore()
    expect(again.choice).toEqual({ fees: false, vat: true })
    again.setVat(false)
    again.setFees(true)
    expect(new PriceShownStore().choice).toEqual({ fees: true, vat: false })
    expect(localStorage.getItem(VAT_KEY)).toBe('false')
  })

  /* A private window or a blocked site: the default, and a choice that holds
   * while the app is open. */
  it('reads the default and still switches where storage is blocked', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked })
    const s = new PriceShownStore()
    expect(s.choice).toEqual({ fees: true, vat: true })
    s.setFees(false)
    expect(s.fees).toBe(false)
  })

  it('notes the rate a price answer carried, and its absence', () => {
    const s = new PriceShownStore()
    s.heard({ zone: 'SE3', currency: 'SEK', slots: [], stale: false, vatPermille: 250 })
    expect(s.heardVat).toBe(250)
    s.heard({ zone: 'SE3', currency: 'SEK', slots: [], stale: false })
    expect(s.heardVat).toBeNull()
  })
})

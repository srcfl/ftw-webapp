/* A price axis that stands on zero.
 *
 * The iPhone's `PriceScale`. Every bar starts at 0 and the top is a round
 * figure just over the dearest price, so 440 against 550 öre looks a fifth
 * dearer, not five times (Erik, 1 Nov 2026). A price below zero hangs under
 * the zero line, on a round figure of its own.
 */

import { unitFor } from '$vendor/ftw/price-units.js'

export class PriceScale {
  /** The round price the top stands for, in minor units. */
  readonly top: number
  /** Zero, or a round price under it when the window holds one below zero. */
  readonly bottom: number
  /** The prices the grid lines mark: half the top and the top. */
  readonly lines: readonly number[]
  readonly currency: string

  /** The scale for `values`, in minor units per kWh. With nothing priced it
   *  still has a top, so a strip keeps its shape. */
  constructor(values: readonly number[], currency = '') {
    const finite = values.filter(Number.isFinite)
    const unit = unitFor(currency).scale
    // Round in the unit drawn (öre, cent, Kč), then back to minor.
    const hi = Math.max(finite.length ? Math.max(...finite) : 0, 0) * unit
    const lo = Math.min(finite.length ? Math.min(...finite) : 0, 0) * unit
    const top = PriceScale.round(Math.max(hi, unit)) / unit
    this.top = top
    this.bottom = lo < 0 ? -PriceScale.round(-lo) / unit : 0
    this.lines = [top / 2, top]
    this.currency = currency
  }

  /** Three to five round prices from zero to the top, for an axis: steps of
   *  1, 2, 2.5 or 5 times a power of ten, four when they can be. */
  get ticks(): number[] {
    const unit = unitFor(this.currency).scale
    const t = this.top * unit
    if (!(t > 0) || !Number.isFinite(t)) return []
    const decade = 10 ** Math.floor(Math.log10(t))
    let best: number | null = null
    for (const k of [-2, -1, 0]) {
      for (const m of [1, 2, 2.5, 5]) {
        const step = m * decade * 10 ** k
        const n = t / step
        const whole = Math.round(n)
        if (Math.abs(n - whole) >= 1e-6 || whole < 3 || whole > 5) continue
        if (best !== null && Math.abs(t / best - 4) <= Math.abs(n - 4)) continue
        best = step
      }
    }
    const step = best ?? t / 2
    const out: number[] = []
    for (let v = step; v <= t * (1 + 1e-9); v += step) out.push(v / unit)
    return out
  }

  /** Where `minor` sits: 0 at the bottom, 1 at the top. */
  fraction(minor: number): number {
    if (!(this.top > this.bottom)) return 0
    return Math.min(1, Math.max(0, (minor - this.bottom) / (this.top - this.bottom)))
  }

  /** Where zero sits: 0 unless a price falls below it. */
  get zero(): number {
    return this.fraction(0)
  }

  /** A grid line's figure in the unit drawn, with no trailing zero: "300", "2.5". */
  label(minor: number): string {
    const shown = minor * unitFor(this.currency).scale
    const decimals = [0, 1, 2].find((d) => {
      const v = shown * 10 ** d
      return Math.abs(v - Math.round(v)) < 1e-6
    }) ?? 2
    return shown.toFixed(decimals)
  }

  /** The first of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten at or
   *  over `v`: 556 gives 600, 182 gives 200, 142 gives 150. */
  static round(v: number): number {
    if (!Number.isFinite(v) || v <= 0) return 1
    const decade = 10 ** Math.floor(Math.log10(v))
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
      if (m * decade >= v * (1 - 1e-9)) return m * decade
    }
    return 10 * decade
  }
}

import { describe, it, expect } from 'vitest'
import { soldW } from './plan'
import type { PlanSlot } from '$lib/protocol/messages'

const at = (batteryW: number, gridW: number): PlanSlot => ({
  startMs: 0, durationMs: 900_000, batteryW, gridW, priceMinor: 80, reason: 'idle',
})

// The phone's PlanEntry.Slot.soldW, which its plan draws in the grid's
// magenta (ftw-app appleApp/FTWKit PlanGlance.swift).
describe('soldW', () => {
  it('is what leaves the meter, up to what the battery gives', () => {
    expect(soldW(at(-2000, 300)), 'covers the home').toBe(0)
    expect(soldW(at(-2000, -400)), 'sells a part').toBe(400)
    expect(soldW(at(-2000, -5000)), 'the sun sells the rest').toBe(2000)
  })

  it('is nothing while the battery charges or waits', () => {
    expect(soldW(at(2000, -400))).toBe(0)
    expect(soldW(at(-100, -900))).toBe(0)
  })
})

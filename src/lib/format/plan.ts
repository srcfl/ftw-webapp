/* What of a planned discharge the home sells.
 *
 * The Plan tab's own sentences, headline and timeline went with the iPhone's
 * dial and lanes (plan-dial.ts, plan-lines.ts); the dial, the strip and the
 * lanes still read this one rule.
 */

/** Within this of zero the battery and the meter count as still, as the phone's PlanGlance.idleW. */
const SELL_W = 100

/**
 * The watts of a planned discharge that leave through the meter: what the
 * home sells beyond its own use, up to what the battery gives. Zero while the
 * battery charges, waits or only covers the home. The phone's
 * PlanEntry.Slot.soldW, which its plan draws in the grid's magenta.
 */
export function soldW(slot: { batteryW: number; gridW: number | null }): number {
  const grid = slot.gridW
  if (grid === null || !(slot.batteryW < -SELL_W && grid < -SELL_W)) return 0
  return Math.min(-slot.batteryW, -grid)
}

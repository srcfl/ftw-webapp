/* Demo wiring: a simulated box, ticking in the browser.
 *
 * Lets the whole client be tested and demonstrated without hardware, a relay,
 * or a Pi on the desk. Production loads it only after someone chooses the
 * public demo; it never sits on the path to the first frame.
 *
 * Fault switches are exposed on `window.ftwSim` so the failure states can be
 * driven by hand while looking at the screen. Most of what this app does is
 * failure semantics, and those need to be seen, not only asserted.
 */

import { SimBox, type SimFaults } from '$lib/sim/box'
import { twoCars } from '$lib/sim/cars'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import type { SiteStore } from '$lib/state/site.svelte'

export interface SimHandle {
  box: SimBox
  stop: () => void
  /** Force a fault and watch the UI respond. */
  fault: (patch: Partial<SimFaults>) => void
  /**
   * Lose the wire the way a socket loses it, and bring it back.
   *
   * The failure state that cannot be reached with a fault switch: the box is
   * fine, the connection is not. Everything asked for rather than streamed —
   * the plan, a history window, the price day — fails the moment this is
   * called, and healing is what happens on the way back. `drop('relay is
   * busy')` closes it as a full relay does.
   */
  drop: (reason?: string) => void
  restore: () => void
}

declare global {
  // eslint-disable-next-line no-var
  var ftwSim: SimHandle | undefined
}

export function attachSimulatedSite(store: SiteStore): SimHandle {
  // A box that keeps cars, with two: the Model Y on the carport while the
  // simulated cable is in (17:00 to 07:00 UTC), and the Zoe away.
  // `?homeKnown=0.62`: the box knew the home's use for that share of each
  // day, so the savings read partial with every price in place.
  const known = Number(new URLSearchParams(location.search).get('homeKnown'))
  const box = new SimBox({
    cars: twoCars(Date.now()),
    faults: known > 0 && known <= 1 ? { homeKnownShare: known } : {},
  })

  // Roughly what the relay costs in production. Zero latency would hide every
  // pending state the UI is supposed to handle.
  const carrier = new LoopbackCarrier(box, { latencyMs: 120 })
  store.connect(carrier)

  // The box defends an import ceiling; the Now view explains that.
  store.ceilingW = 11_000

  const timer = setInterval(() => box.tick(1000), 1000)
  let stopped = false

  const handle: SimHandle = {
    box,
    stop: () => {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      carrier.close('simulator stopped')
      if (globalThis.ftwSim === handle) globalThis.ftwSim = undefined
    },
    fault: (patch) => {
      box.faults = { ...box.faults, ...patch }
    },
    drop: (reason = 'dropped from the console') => carrier.drop(reason),
    restore: () => carrier.restore(),
  }

  globalThis.ftwSim = handle
  return handle
}

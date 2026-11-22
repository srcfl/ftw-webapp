/* What the car drew today, hour by hour, from the box's energy ledger.
 *
 * The iPhone's CarEnergyModel. The history tiles carry no car, so this reads
 * GET /api/energy/history through the API passthrough. The caller names the
 * ask with the hour, as the iPhone does: a new hour, or a new day, asks again.
 */

import { callBox, BoxApiError } from './box-api'
import { carHours, type CarHour } from '$lib/format/day'
import type { SiteStore } from './site.svelte'

export class CarEnergyStore {
  hours = $state.raw<CarHour[]>([])
  /** The box answered at least once. */
  loaded = $state(false)
  /** What happens now, while nothing has come. */
  problem = $state<string | null>(null)

  #site: SiteStore

  constructor(site: SiteStore) {
    this.#site = site
  }

  /** From `sinceMs` to now, in hours. Rejects when the box did not answer. */
  async load(sinceMs: number): Promise<void> {
    const until = Math.floor(Date.now())
    try {
      const wire = await callBox<{ points?: unknown }>(this.#site, {
        method: 'GET',
        path: '/api/energy/history',
        query: { since: String(Math.floor(sinceMs)), until: String(until), bucket: '1h', scope: 'system' },
      })
      this.hours = carHours(wire.points)
      this.loaded = true
      this.problem = null
    } catch (err) {
      if (err instanceof BoxApiError) this.problem = err.help
      throw err
    }
  }
}

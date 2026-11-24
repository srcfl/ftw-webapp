/* What the home saved, from GET /api/savings/daily.
 *
 * The last seven days, for the day and the week, and the month so far: each
 * the box's answer as it gave it, with its totals, and when it gave it. One
 * place asks, so History's figure and the savings page read the same answer.
 *
 * Asked only while someone looks; the caller names the ask with the quarter
 * hour, as the iPhone does, because today's figures grow with the box's
 * ledger and a quarter is as fresh as a glance needs. What is on screen stays,
 * dated, when an ask fails; the ask heals itself.
 */

import { callBox, BoxApiError } from './box-api'
import { savingsAnswer, type StampedSavings } from '$lib/format/savings-glance'
import type { SiteStore } from './site.svelte'

export type SavingsSpan = 'week' | 'month'

export class SavingsStore {
  week = $state.raw<StampedSavings | null>(null)
  month = $state.raw<StampedSavings | null>(null)
  /** What happens now, while nothing has come. Null when there is nothing
   *  to say, or while the box is only being waited for. */
  problem = $state<string | null>(null)

  #site: SiteStore

  constructor(site: SiteStore) {
    this.#site = site
  }

  /** Rejects when the box did not answer, so the caller's ask can heal. */
  async load(span: SavingsSpan, days: number): Promise<void> {
    try {
      const wire = await callBox<unknown>(this.#site, {
        method: 'GET',
        path: '/api/savings/daily',
        query: { days: String(days) },
      })
      this[span] = { answer: savingsAnswer(wire), asOfMs: Date.now() }
      this.problem = null
    } catch (err) {
      if (!this.week && !this.month && err instanceof BoxApiError) this.problem = err.help
      throw err
    }
  }
}

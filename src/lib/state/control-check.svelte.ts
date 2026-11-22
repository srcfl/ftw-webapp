/* The box's own answer to "Are we in control?": `control_feedback` from
 * GET /api/status, one row per device function. The status line says when a
 * device needs a look, and the control sheet says why.
 *
 * Core works the answer out only when asked, so this asks while a home's
 * line is on screen, and only when the answer may have changed: on looking,
 * once the last answer is a minute old; when the stream says something that
 * changes it (dispatch blocked or freed, a device going quiet or coming
 * back, a new mode); at each new quarter and each new plan, when FTW's
 * targets move; when the battery's or the car's power moved since the
 * answer; and once more when a device was still within the time Core gives
 * it to respond. Never on a timer. The iPhone's ControlCheck.swift.
 */

import { controlRows, planNowWords, type ControlFeedback } from '$lib/format/control-feedback.js'
import { FID } from '$lib/format/explanation'
import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
import type { SiteStore } from './site.svelte'

/** An answer stands this long for someone who starts looking. */
export const STANDS_MS = 60_000
/** Power that moved this much since the answer asks again. */
const MOVE_W = 500
const MOVE_SHARE = 0.3
/** Never more often than this for a move, however far it went. */
const MIN_GAP_MS = 15_000
/** Core's wait for a device to respond, and a little more. */
export const RESPONDS_MS = 20_000
export const CAR_RESPONDS_MS = 130_000
/** While the batteries are off the plan, the numbers are asked for each minute. */
const PLAN_REREAD_MS = 60_000
/** A failed ask is asked again after this. */
const RETRY_MS = 15_000

const NO_ANSWER = "Your box didn't answer. Still trying."

/** Whether the battery or the car moved enough since the answer to change it. */
export function moved(before: ReadonlyMap<number, number>, now: ReadonlyMap<number, number>): boolean {
  return [FID.BATTERY_W, FID.EV_W].some((fid) => {
    const w = now.get(fid)
    if (w === undefined) return false
    const was = before.get(fid) ?? 0
    return Math.abs(w - was) > Math.max(MOVE_W, Math.abs(was) * MOVE_SHARE)
  })
}

/** When to ask again for a device still within its time to respond; null when none is. */
export function followUpMs(rows: readonly Pick<ControlFeedback, 'reason' | 'kind'>[]): number | null {
  const waits = rows.filter((r) => r.reason === 'waiting_response').map((r) => (r.kind === 'ev' ? CAR_RESPONDS_MS : RESPONDS_MS))
  return waits.length ? Math.max(...waits) : null
}

export class ControlCheck {
  rows = $state.raw<ControlFeedback[]>([])
  /** Core's plan_now from the same answer. */
  planNow = $state.raw<unknown>(null)
  /** When the box last answered, by the phone clock. */
  readAtMs = $state<number | null>(null)
  /** The last read failed, with a sentence to show. */
  problem = $state<string | null>(null)
  /** Since when a line has been on screen; null while none is. */
  lookingSinceMs = $state<number | null>(null)

  #site: SiteStore
  #asked: string | null = null
  #epoch = 0
  #generation = 0
  #wattsAtRead: ReadonlyMap<number, number> = new Map()
  #followUp: ReturnType<typeof setTimeout> | null = null
  #destroyed = false

  constructor(site: SiteStore) {
    this.#site = site
  }

  /** The box answers only over its own API, on a session that streams. */
  get canRead(): boolean {
    const s = this.#site.session
    return s.phase === 'streaming' && s.caps.has(CAP_API_PASSTHROUGH)
  }

  /** The answer is current while the session streams. */
  get live(): boolean {
    return this.readAtMs !== null && this.#site.session.phase === 'streaming'
  }

  /** Core's warnings and alarms, while the answer is current. An answer from
   *  before someone started looking stands only as long as it would be asked again. */
  get attention(): ControlFeedback[] {
    const since = this.lookingSinceMs
    const at = this.readAtMs
    if (!this.live || since === null || at === null || at < since - STANDS_MS) return []
    return this.rows.filter((r) => r.severity === 'warning' || r.severity === 'alarm')
  }

  /** What the batteries do beside what the plan meant; null unless current and off it. */
  get planWords(): ReturnType<typeof planNowWords> {
    return this.live ? planNowWords(this.planNow) : null
  }

  /** The stream's facts behind the answer. A new key is a reason to ask again. */
  get key(): string {
    const s = this.#site.session
    const quiet = [...s.sources].filter(([, src]) => src.state !== 'live').map(([id]) => id).sort().join(',')
    return `${s.phase === 'streaming'} ${s.dispatchBlockedBy.join(',')} ${quiet} ${s.fields.get(FID.MODE) ?? '-'}`
  }

  /** A line came on screen. */
  activate(now = Date.now()): void {
    if (this.lookingSinceMs !== null) return
    this.lookingSinceMs = now
    // An old answer is asked for again; a recent one stands.
    if (this.readAtMs === null || now - this.readAtMs >= STANDS_MS) this.#asked = null
    this.evaluate(now)
  }

  deactivate(): void {
    this.lookingSinceMs = null
    this.#clearFollowUp()
    // Nobody will ask again, so what it said about the plan goes stale.
    this.planNow = null
  }

  /** Ask when the answer may have changed. Cheap: call it on every frame. */
  evaluate(now = Date.now()): void {
    if (this.#destroyed || this.lookingSinceMs === null || !this.canRead) return
    const s = this.#site.session
    if (this.readAtMs !== null && now - this.readAtMs >= MIN_GAP_MS && moved(this.#wattsAtRead, s.fields)) this.#epoch++
    const want = `${this.key} q${Math.floor(now / 900_000)} p${s.plan?.rev ?? 0} e${this.#epoch}`
    if (want === this.#asked) return
    this.#asked = want
    void this.read()
  }

  /** Ask now: the control sheet does as it opens. */
  async read(): Promise<void> {
    if (!this.canRead) return
    const mine = ++this.#generation
    const site = this.#site
    const fields = site.session.fields
    try {
      const { callBox } = await import('./box-api')
      const status = await callBox<{ control_feedback?: unknown; plan_now?: unknown } | null>(site, { method: 'GET', path: '/api/status' })
      if (mine !== this.#generation || this.#destroyed) return
      this.rows = controlRows(status?.control_feedback)
      this.planNow = status?.plan_now ?? null
      this.readAtMs = Date.now()
      this.problem = null
      this.#wattsAtRead = fields
      const plan = planNowWords(this.planNow) ? PLAN_REREAD_MS : null
      const waits = [followUpMs(this.rows), plan].filter((w): w is number => w !== null)
      this.#again(waits.length ? Math.min(...waits) : null)
    } catch (err) {
      if (mine !== this.#generation || this.#destroyed) return
      const help = (err as { help?: unknown } | null)?.help
      this.problem = typeof help === 'string' ? help : NO_ANSWER
      this.planNow = null
      this.#again(RETRY_MS)
    }
  }

  destroy(): void {
    this.#destroyed = true
    this.#clearFollowUp()
  }

  #again(ms: number | null): void {
    this.#clearFollowUp()
    if (ms === null || this.lookingSinceMs === null) return
    this.#followUp = setTimeout(() => {
      this.#followUp = null
      this.#epoch++
      this.evaluate()
    }, ms)
  }

  #clearFollowUp(): void {
    if (this.#followUp) clearTimeout(this.#followUp)
    this.#followUp = null
  }
}

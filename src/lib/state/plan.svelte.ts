/* The plan, and changing how the site is run.
 *
 * Kept apart from SiteStore because the plan is asked for rather than
 * streamed, and because a change in flight has a lifecycle the telemetry
 * path does not: sent, received, and what the box did with it — applied,
 * refused, or taken and never confirmed, which is its own answer and not a
 * failure. The iPhone's ModeModel: a mode, a planning style or the battery's
 * sale, each one change at a time, each with its receipt.
 */

import type { Plan, SiteMode, CmdResult, ModeInfo } from '$lib/protocol/messages'
import { OP_PLANNER_PREFS_SET, OP_SET_MODE } from '$lib/protocol/messages'
import { CommandError } from '$lib/protocol/session'
import { CAP_PLAN_DISPATCH, SCOPE_MODE_WRITE } from '$lib/protocol/contract'
import {
  PLANNER_FALLBACK_MODE,
  clampSafetyK,
  mappedPlannerMode,
  prefsFromWire,
  styleForK,
  trustFromSafetyK,
  type PlannerPrefs,
  type PlannerPrefsChange,
  type PlannerPrefsWire,
} from '$lib/format/plan-prefs'
import { failure, isPlan, modeLabel, modeName, receipt, refusal, type Ask, type Change, type Receipt } from '$lib/format/mode-words'
import { callBox } from './box-api'
import type { SiteStore } from './site.svelte'
import { FID } from '$lib/format/explanation'

/** How long a change the box applied keeps its receipt on screen. */
export const DONE_SHOWN_MS = 8_000
/** Plans within this of a change of the person's own are that change
 *  settling; a later one is the box's own replan. */
export const MOVE_HOLD_MS = 2 * 60_000

export class PlanStore {
  #site: SiteStore
  #timer: ReturnType<typeof setTimeout> | null = null
  #prefsVersion = 0

  /**
   * What the box intends to do, read where the session keeps it.
   *
   * The session holds the one copy, because a plan does not only arrive as an
   * answer: the box replans after a mode change made from any phone and
   * pushes the result unasked, with no request id. A copy held here caught
   * only the answers, so a long-lived connection drained to "no plan" while
   * the session's plan moved on without it.
   */
  get plan(): Plan | null {
    return this.#site.session.plan
  }

  /**
   * Bumped when something other than the session wants the plan again.
   *
   * Part of the name `askWhenLive` asks under, so a replan chased after a
   * mode change is the same rule as every other ask: one place decides when
   * to ask again, and one place heals an ask that failed.
   */
  want = $state(0)

  loading = $state(false)
  /** Set when the box could not answer. A sentence, never a code. */
  problem = $state<string | null>(null)
  /** Household planner prefs, as the last GET /api/planner/prefs answered. */
  prefs = $state<PlannerPrefs | null>(null)
  /** The last change this phone sent, followed to the box's answer. An
   *  applied one goes after `DONE_SHOWN_MS`; any other stays until the next. */
  change = $state.raw<Change | null>(null)
  /** The plan before a change of the person's own, and when the change's
   *  plan came. Gone with the box's next plan of its own accord. */
  move = $state.raw<{ before: Plan; atMs: number } | null>(null)
  #awaiting: { plan: Plan; atMs: number } | null = null
  #taken: Plan | null = null

  constructor(site: SiteStore) {
    this.#site = site
  }

  /**
   * Every mode this box accepts, as the box ordered them.
   *
   * The app renders what it is given rather than a list it was compiled with,
   * so a box running a newer FTW can offer a strategy this build has never
   * heard of. Hidden-tier modes are valid over the API but never buttons.
   */
  get modes(): ModeInfo[] {
    return this.#site.session.modes.filter((m) => m.tier !== 'hidden')
  }

  /**
   * Manual fallbacks, and only those.
   *
   * Planner keys stay in the catalogue — Home Assistant still sets them —
   * and they are not buttons. The Plan card's knobs are the household prefs.
   * Hidden-tier modes stay hidden.
   */
  get manualModes(): ModeInfo[] {
    return this.modes.filter((m) => !m.key.startsWith('planner_'))
  }

  /**
   * The mode the box reports, which is the only one that counts.
   *
   * Field 1 is an index into the catalogue the box sent at handshake, which
   * keeps lane 0 numeric and its frames a fixed size.
   *
   * While a change is in flight the UI shows the requested mode so the tap
   * feels immediate — but this getter never lies about what the box said, so
   * a rejected change snaps back rather than leaving a wrong state on screen.
   */
  get actualMode(): SiteMode | null {
    const index = this.#site.session.fields.get(FID.MODE)
    if (index === undefined) return null
    return this.#site.session.modes[index]?.key ?? null
  }

  /** The choice while it is on its way, and once applied until its receipt
   *  goes; else what the box reports. A refusal snaps back at once, and a
   *  change taken but never confirmed shows the box's mode. */
  get shownMode(): SiteMode | null {
    const c = this.change
    if (c?.ask.kind === 'mode' && (c.result === null || c.result === 'applied')) return c.ask.mode
    return this.actualMode
  }

  /** The battery may sell. Not yet asked is off, as the iPhone shows it. */
  get shownExport(): boolean {
    return this.prefs?.batteryExport === 'allowed'
  }

  /** "Plan · Balanced", or a manual mode's name. */
  get label(): string | null {
    const key = this.shownMode
    return modeLabel(key, this.#info(key)?.label, this.prefs?.safetyK ?? null)
  }

  /**
   * True when the shown mode is a manual fallback, not a forecast plan.
   *
   * A planner key — including one this build has never rendered a button
   * for — is the plan.
   */
  get inManual(): boolean {
    const mode = this.shownMode
    return mode !== null && !isPlan(mode)
  }

  /** A change is on the wire. One at a time. */
  get sending(): boolean {
    return this.change !== null && this.change.result === null
  }

  get controlsLocked(): boolean {
    return this.sending
  }

  /** Caps kept from an earlier launch draw a control; only a box that has
   *  spoken in this session makes it work. */
  get heardFromBox(): boolean {
    return this.#site.session.heardFromBox
  }

  /** Commands travel only on a streaming session. */
  get connected(): boolean {
    return this.#site.session.phase === 'streaming' && this.#site.carrier !== 'cache'
  }

  /** The receipt of the last change: three marks and a sentence. */
  get outcome(): Receipt | null {
    const c = this.change
    if (!c) return null
    // The box's receipt of a mode change rides on the session's.
    const acked = c.acked || (c.ask.kind === 'mode' && c.result === null && this.#site.modeReceipt === 'accepted')
    return receipt({ ...c, acked }, (key) => modeName(key, this.#info(key)?.label), this.#doubt(c))
  }

  /** A change the box took and never confirmed, while what it reports still differs. */
  #doubt(c: Change): boolean {
    if (c.result !== 'unconfirmed') return false
    const a = c.ask
    if (a.kind === 'mode') return this.actualMode !== a.mode
    if (a.kind === 'style') return this.prefs === null || styleForK(this.prefs.safetyK).style.k !== styleForK(a.k).style.k
    return this.shownExport !== a.on
  }

  #info(key: string | null): ModeInfo | undefined {
    return key === null ? undefined : this.#site.session.modes.find((m) => m.key === key)
  }

  /**
   * Whether to draw the mode buttons at all.
   *
   * Two questions, and both have to be yes. The box has to offer dispatch,
   * and this enrolment has to carry the scope the operation needs — the same
   * scope the box checks before the dispatcher ever sees the command. Drawing
   * a control a viewer will be refused is the one thing this app must not do:
   * they tap it, watch it fail, and learn that the app lies.
   *
   * Hiding is presentation. The refusal is still the box's, so an app that
   * gets this wrong is merely rude rather than unsafe.
   */
  get canControl(): boolean {
    return this.#site.session.caps.has(CAP_PLAN_DISPATCH) && this.#hasModeScope
  }

  /**
   * Why there are no buttons — because the two reasons are different
   * sentences, and "this box doesn't support it" is false for a guest in a
   * house whose box supports it perfectly.
   *
   * Null until the box has answered, and that is the third case rather than a
   * missing one. Before its hello, `caps` is empty because nobody asked and
   * `role` reads owner because that is what an old box means by silence —
   * rendered as an answer, the pair says "this box doesn't support changing
   * how it runs" on every cold start, about a box that has said nothing. The
   * sharing screen had the same bug and the same cause.
   */
  get whyNoControl(): 'box' | 'role' | null {
    if (!this.#site.session.heardFromBox) return null
    if (this.canControl) return null
    return this.#hasModeScope ? 'box' : 'role'
  }

  /**
   * The grant the box named, not this app's expansion of the role.
   *
   * `hello_ok` carries both, and the box sends both for exactly this: the
   * role is what the sentence beside the buttons names, and the scope list is
   * what a control is checked against. Expanding the role here instead put
   * this app's copy of the registry's table above the box's answer, so a box
   * whose table had moved on was overruled by an older one.
   */
  get #hasModeScope(): boolean {
    return this.#site.session.scopes.has(SCOPE_MODE_WRITE)
  }

  /**
   * Reload the plan until its revision moves past the one on screen.
   *
   * Every three seconds for at most thirty: the box acknowledges a mode
   * change before its optimizer has replanned, so the first fetch usually
   * returns the plan of the old mode with its old rev.
   */
  async #followPlan(): Promise<void> {
    const before = this.plan?.rev
    for (let attempt = 0; attempt < 10; attempt++) {
      // Asks by changing the question rather than fetching here. A fetch of
      // its own would be a second one outside `askWhenLive`, and when these
      // thirty seconds were up a failed one would leave the screen saying it
      // was still trying while nothing was.
      this.want += 1
      await new Promise((r) => setTimeout(r, 3_000))
      if (this.plan?.rev !== before) return
    }
  }

  /**
   * Ask for the plan, and say so when the box could not send one.
   *
   * The answer itself lands on session state, where `plan` reads it — this
   * only asks and owns the failure sentence. Rejects on failure as well as
   * saying it, because the caller that heals this — `askWhenLive` — has no
   * other way to tell an answer from a failure the store swallowed. The view
   * keeps whatever plan it had either way.
   */
  async load(): Promise<void> {
    this.loading = true
    this.problem = null
    try {
      await this.#site.plan()
      await this.#refreshPrefs()
    } catch (err) {
      // A plan the box could not send is not a broken app. What happens now
      // is that the app asks again on its own, so that is what it says — the
      // sentence is true because askWhenLive makes it true.
      this.problem = "Couldn't get the plan from your box. Still trying."
      throw err
    } finally {
      this.loading = false
    }
  }

  /**
   * Read household prefs. mapped_mode is whatever the box said.
   */
  async #refreshPrefs(): Promise<void> {
    const version = ++this.#prefsVersion
    const wire = await callBox<PlannerPrefsWire>(this.#site, {
      method: 'GET',
      path: '/api/planner/prefs',
    })
    if (version === this.#prefsVersion) this.prefs = prefsFromWire(wire)
  }

  /**
   * Send only the changed preference. Core keeps the other value, including
   * changes another client made after this phone's last read. The choice
   * shows at once; a refusal puts back what the box had.
   */
  async setPrefs(change: PlannerPrefsChange): Promise<void> {
    if (this.sending || !this.canControl || !this.prefs) return
    const prev = this.prefs
    const k = clampSafetyK(change.safety_k ?? prev.safetyK)
    const batteryExport = change.battery_export ?? prev.batteryExport
    const ask: Ask = change.safety_k !== undefined
      ? { kind: 'style', k }
      : { kind: 'export', on: batteryExport === 'allowed' }
    this.#prefsVersion += 1
    this.prefs = {
      forecastTrust: trustFromSafetyK(k),
      batteryExport,
      safetyK: k,
      mappedMode: prev.mappedMode,
    }
    const args = change.safety_k === undefined ? { ...change } : { ...change, safety_k: k }
    const applied = await this.#send(ask, OP_PLANNER_PREFS_SET, args)
    if (!applied) {
      this.prefs = prev
      return
    }
    // The write landed. Read mapped_mode back. A failed read leaves the
    // last mapped mode in place — it does not invent one from the
    // permission that was just sent.
    try {
      await this.#refreshPrefs()
    } catch {
      /* the next load() asks again */
    }
  }

  /** A planning style, by its margin: one command, only when it changed. */
  async setStyle(k: number): Promise<void> {
    if (this.prefs && styleForK(this.prefs.safetyK).style.k === k) return
    await this.setPrefs({ safety_k: k })
  }

  /** Whether the battery may sell to the grid when it pays. */
  async setExport(on: boolean): Promise<void> {
    if (this.shownExport === on && this.prefs?.batteryExport !== 'unknown') return
    await this.setPrefs({ battery_export: on ? 'allowed' : 'not_allowed' })
  }

  /**
   * Hand a manually driven house back to the plan.
   *
   * Which planner mode that is comes from a fresh prefs read. A failed read,
   * or a mapped_mode that is not a planner key, is the mode that never sells
   * from the battery — never a hard-coded active arbitrage, and never
   * whichever primary mode the catalogue listed first.
   */
  async usePlan(): Promise<void> {
    let mode: SiteMode = PLANNER_FALLBACK_MODE
    try {
      const wire = await callBox<PlannerPrefsWire>(this.#site, {
        method: 'GET',
        path: '/api/planner/prefs',
      })
      this.prefs = prefsFromWire(wire)
      mode = mappedPlannerMode(wire)
    } catch {
      mode = PLANNER_FALLBACK_MODE
    }
    await this.setMode(mode)
  }

  /**
   * Ask the box to run the site differently.
   *
   * Optimistic in the UI, never in the model: the choice shows at once, and
   * `actualMode` still reports what the box last said. If the box refuses,
   * the screen snaps back to the truth.
   */
  async setMode(mode: SiteMode): Promise<void> {
    // A second request would carry the in-flight request's control revision.
    if (this.sending || mode === this.shownMode) return
    await this.#send({ kind: 'mode', mode }, OP_SET_MODE, { mode })
  }

  /** One change, from tap to the box's answer. True when the box applied it. */
  async #send(ask: Ask, op: string, args: Record<string, unknown>): Promise<boolean> {
    this.#clearTimer()
    const change: Change = { ask, acked: false, result: null }
    this.change = change
    // The plan on screen is the one the next is set beside.
    if (this.plan) this.#awaiting = { plan: this.plan, atMs: Date.now() }
    let result: Change['result']
    try {
      const r: CmdResult = await this.#site.command(op, args)
      result = r.state === 'applied' || r.state === 'superseded' || r.state === 'unconfirmed'
        ? r.state
        : { refused: refusal(r.state, r.error?.code) }
    } catch (err) {
      result = { refused: failure(err instanceof CommandError ? err.code : undefined) }
    }
    // A newer change owns the screen.
    if (this.change !== change) return result === 'applied'
    const acked = typeof result === 'string' || this.#site.modeReceipt === 'accepted'
    this.change = { ask, acked, result }
    if (result !== 'applied') return false
    // The plan is a function of the mode and the prefs, so it is now wrong
    // on screen — and the box replans in the background, so one reload can
    // race the optimizer and fetch the old plan again. Follow until the
    // revision moves, then stop.
    void this.#followPlan()
    this.#timer = setTimeout(() => {
      if (this.change?.result === 'applied' && this.change.ask === ask) this.change = null
      this.#timer = null
    }, DONE_SHOWN_MS)
    return true
  }

  /**
   * Take the session's plan as it arrives. The plan a change of the
   * person's own brought is set beside the one before it; plans that follow
   * within `MOVE_HOLD_MS` are the same change settling, and a later one is
   * the box's own replan, which ends the comparison.
   */
  take(p: Plan | null, now = Date.now()): void {
    const prev = this.#taken
    this.#taken = p
    if (!p || !prev || p.rev === prev.rev) return
    const before = this.#awaiting
    if (before) {
      this.#awaiting = null
      if (now - before.atMs < MOVE_HOLD_MS) {
        this.move = { before: before.plan, atMs: now }
        return
      }
    }
    if (this.move && now - this.move.atMs >= MOVE_HOLD_MS) this.move = null
  }

  destroy(): void {
    this.#clearTimer()
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
  }
}

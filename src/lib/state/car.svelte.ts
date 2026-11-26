/* The car page's state: the charger and, on a box that lists `der.car`, the
 * cars themselves, and one command per control followed from tap to outcome.
 *
 * The iPhone's LoadpointsModel and CarsModel. The chargers come from
 * LoadpointsStore, which the old sheet also reads. The cars come from
 * `GET /api/cars` and take `car.soc.set` and `car.goal.set`; "Which car?" is
 * `session.car.set`, and the owner keeps the list with `car.add`,
 * `car.update` and `car.remove`. A box without cars keeps the loadpoint ops
 * and the schedule PUT.
 */

import { callBox, BoxApiError } from './box-api'
import { refreshCharging } from './charging-watch'
import { readCars } from './cars-read'
import { LoadpointsStore } from './loadpoints.svelte'
import { ampsToWatts, chargeCurrent, localInputToUtcMinutes, wattsToAmps, type Loadpoint } from '$lib/format/ev'
import { carLevel, carSchedule, chargerLevel, goalDays, isHolding, type Car, type Level, type LevelSet, type Schedule } from '$lib/format/car'
import {
  askFor,
  boostRefusal,
  carRefusal,
  failure,
  measuresAsk,
  refusal,
  step,
  surplusRefusal,
  type Ask,
  type HoldChoice,
  type Result,
  type Step,
} from '$lib/format/car-command'
import { NEW_CAR, askingChargers, carOn, chargerOf, listRefusal, mintCarId, orderedCars, visitorChargers, type Choice, type Edit } from '$lib/format/cars'
import { CAP_DER_CAR, SCOPE_CARS_WRITE } from '$lib/protocol/contract'
import {
  OP_CAR_ADD,
  OP_CAR_GOAL_SET,
  OP_CAR_REMOVE,
  OP_CAR_SOC_SET,
  OP_CAR_UPDATE,
  OP_SESSION_CAR_SET,
  OP_LOADPOINT_BOOST,
  OP_LOADPOINT_HOLD,
  OP_LOADPOINT_SOC_SET,
  OP_LOADPOINT_SURPLUS_ONLY_SET,
  type CmdResult,
} from '$lib/protocol/messages'
import type { SiteStore } from './site.svelte'

/** The page's four controls, each with at most one command standing. */
export type Control = 'hold' | 'level' | 'surplus' | 'boost'

/** A command under its control, for the charger or car it was sent for. */
export interface Standing {
  id: string
  step: Step
}

export type GoalSave = { kind: 'saving' } | { kind: 'saved' } | { kind: 'removed' } | { kind: 'failed'; help: string }

/** A success stays this long; a refusal stays until the next tap. */
export const DONE_SHOWN_MS = 20_000
/** How long a confirmed charge command waits for lane 0 to show it. */
export const MEASURE_WAIT_MS = 60_000

export class CarStore {
  readonly loadpoints: LoadpointsStore

  /** The box's cars, from a box that keeps them. Empty otherwise. */
  cars = $state.raw<Car[]>([])
  carsReadAt = $state<number | null>(null)
  carsError = $state<string | null>(null)

  /** The plan's shortfall per charger, in battery watt-hours. */
  shortfallWh = $state.raw<Record<string, number>>({})

  steps = $state.raw<Partial<Record<Control, Standing>>>({})
  goalSave = $state.raw<GoalSave | null>(null)
  /** The car or charger the last goal save was for. */
  goalSaveFor = $state<string | null>(null)
  /** The last "Which car?" answer per charger. */
  choice = $state.raw<Record<string, Choice>>({})
  /** The last change to the list per car; `NEW_CAR` while one is being added. */
  edit = $state.raw<Record<string, Edit>>({})

  /** A level tapped while one is on its way: the next send takes the last. */
  levelWanted = $state<number | null>(null)
  /** Levels this phone set on a charger, kept while the car stays plugged in. */
  levelSet = $state.raw<Record<string, LevelSet>>({})
  /** The speed chosen here for the next Charge now, per charger, in amps. */
  speedChosen = $state.raw<Record<string, number>>({})
  #speedWanted: number | null = null

  #site: SiteStore
  #fades = new Map<Control, ReturnType<typeof setTimeout>>()
  #clears = new Map<string, ReturnType<typeof setTimeout>>()
  #levelSending = false
  /** The id of a car being added, kept until the box confirms it, so a retry updates rather than adds a second. */
  #addingId: string | null = null

  constructor(site: SiteStore) {
    this.#site = site
    this.loadpoints = new LoadpointsStore(site)
  }

  destroy(): void {
    for (const t of this.#fades.values()) clearTimeout(t)
    this.#fades.clear()
    for (const t of this.#clears.values()) clearTimeout(t)
    this.#clears.clear()
    this.loadpoints.destroy()
  }

  /** The box keeps cars apart from chargers. */
  get keepsCars(): boolean {
    return this.#site.session.caps.has(CAP_DER_CAR)
  }

  /** This phone may keep the owner's list: add, rename, remove. */
  get canEdit(): boolean {
    return this.#site.canConfigure && this.#site.session.scopes.has(SCOPE_CARS_WRITE) && this.#site.heardFromBox
  }

  /** This phone may set a car's goal and level and say which car is on a charger. */
  get canControl(): boolean {
    return this.#site.canConfigure && this.#site.heardFromBox
  }

  // ---------- reads ----------

  /** The chargers, and the cars on a box that keeps them. */
  async load(): Promise<void> {
    await Promise.all([this.loadpoints.load(), this.keepsCars ? this.loadCars() : Promise.resolve()])
    // A level set here holds only while the car stays plugged in.
    const gone = Object.keys(this.levelSet).filter((id) => !this.loadpoints.points.some((lp) => lp.id === id && lp.pluggedIn))
    if (gone.length) this.levelSet = Object.fromEntries(Object.entries(this.levelSet).filter(([id]) => !gone.includes(id)))
  }

  async loadCars(): Promise<void> {
    try {
      this.cars = await readCars(this.#site)
      this.carsReadAt = Date.now()
      this.carsError = null
    } catch (err) {
      this.carsError = err instanceof BoxApiError && this.cars.length === 0 ? err.help : 'Not up to date — your box is out of reach'
      throw err
    }
  }

  /** Whether the car makes its goal is the plan's own number. A plan being remade says nothing. */
  async loadShortfall(): Promise<void> {
    const wire = await callBox<{ plan?: { loadpoint_shortfall_wh?: Record<string, unknown> }; meta?: { replanning?: boolean; outdated?: boolean } }>(
      this.#site,
      { method: 'GET', path: '/api/mpc/plan' }
    )
    const out: Record<string, number> = {}
    if (wire?.meta?.replanning !== true && wire?.meta?.outdated !== true) {
      for (const [id, wh] of Object.entries(wire?.plan?.loadpoint_shortfall_wh ?? {})) {
        if (typeof wh === 'number' && Number.isFinite(wh)) out[id] = Math.max(0, wh)
      }
    }
    this.shortfallWh = out
  }

  // ---------- what the page shows ----------

  /** The car on a charger, when the box knows which. */
  carOn(lp: Loadpoint): Car | null {
    return carOn(lp, this.cars)
  }

  /** The charger a car is plugged into. */
  chargerOf(car: Car): Loadpoint | null {
    return chargerOf(car, this.loadpoints.points)
  }

  /** A car by its id, or null. */
  car(id: string | null | undefined): Car | null {
    return id ? (this.cars.find((c) => c.id === id) ?? null) : null
  }

  /** Each car on a charger first, then the rest as the box lists them. */
  get ordered(): Car[] {
    return orderedCars(this.cars, this.loadpoints.points)
  }

  /** The chargers that ask "Which car?". */
  get asking(): Loadpoint[] {
    return askingChargers(this.loadpoints.points)
  }

  /** The chargers with a visitor's car on them. */
  get visitors(): Loadpoint[] {
    return visitorChargers(this.loadpoints.points)
  }

  /** The goal's last save, when it was for this car or charger. */
  goalSaveOf(id: string | null | undefined): GoalSave | null {
    return id && this.goalSaveFor === id ? this.goalSave : null
  }

  /** The level to show: the box's account, or the one it confirmed since its last read. */
  level(lp: Loadpoint | null, car: Car | null, nowMs: number): Level | null {
    if (car) return carLevel(car, this.carsReadAt ?? nowMs, nowMs)
    if (!lp) return null
    const set = this.levelSet[lp.id] ?? null
    const level = chargerLevel(lp, this.loadpoints.readAt ?? nowMs, nowMs, set)
    if (level && set && (this.loadpoints.readAt ?? 0) < set.atMs) return { pct: set.pct, origin: 'you', atMs: set.atMs, setPct: null }
    return level
  }

  /** The goal the plan works to: the car's own, or the charger's schedule. */
  schedule(lp: Loadpoint | null, car: Car | null): Schedule | null {
    if (car) return car.goal ? carSchedule(car.goal) : null
    return lp?.schedule ?? null
  }

  /** The switch as shown: the choice on its way, else the box's. */
  surplusOnly(lp: Loadpoint | null, car: Car | null): boolean {
    const s = this.steps.surplus
    if (s && !s.step.result && s.step.ask.kind === 'surplusOnly') return s.step.ask.on
    return car ? car.surplusOnly : (lp?.surplusOnly ?? false)
  }

  /** The command standing under a control for this charger or car, if any. */
  standing(control: Control, id: string | undefined): Step | null {
    const s = this.steps[control]
    return s && s.id === id ? s.step : null
  }

  sending(control: Control): boolean {
    const s = this.steps[control]
    return !!s && s.step.result === null
  }

  /** Charge now's speed: one on its way, else the box's while it holds, else the one chosen here, else the full current. */
  speed(lp: Loadpoint): number {
    const range = chargeCurrent(lp)
    const fit = (a: number) => Math.min(range.maxA, Math.max(range.minA, a))
    if (this.#speedWanted !== null) return fit(this.#speedWanted)
    if (isHolding(lp) && lp.manualChargeW !== null && lp.manualChargeW > 0) return fit(wattsToAmps(lp, lp.manualChargeW))
    return fit(this.speedChosen[lp.id] ?? range.maxA)
  }

  // ---------- commands ----------

  /** A level tapped. It goes to the box at once; taps made meanwhile fold into the next send. */
  async setLevel(lp: Loadpoint | null, car: Car | null, pct: number): Promise<void> {
    const id = car?.id ?? lp?.id
    if (!id) return
    this.levelWanted = Math.min(100, Math.max(0, Math.round(pct)))
    if (this.#levelSending) return
    this.#levelSending = true
    try {
      let sent: number | null = null
      while (this.levelWanted !== null && this.levelWanted !== sent) {
        const want: number = this.levelWanted
        sent = want
        const r = car
          ? await this.#follow('level', id, { kind: 'level', pct: want }, OP_CAR_SOC_SET, { id, soc: want / 100 }, carRefusal)
          : await this.#follow('level', id, { kind: 'level', pct: want }, OP_LOADPOINT_SOC_SET, { id, soc: want / 100 })
        if (!car && r.kind === 'applied') {
          this.levelSet = { ...this.levelSet, [id]: { pct: r.observed !== null ? Math.round(r.observed * 100) : want, atMs: Date.now() } }
        }
        if (this.levelWanted === want) {
          await (car ? this.loadCars() : this.loadpoints.loadChargers()).catch(() => {})
          if (this.levelWanted === want) this.levelWanted = null
        }
      }
    } finally {
      this.#levelSending = false
    }
  }

  /** Plan, Charge now or Pause. Charge now runs at its speed, with no time limit and no level gate. */
  async hold(lp: Loadpoint, choice: HoldChoice): Promise<void> {
    if (this.sending('hold')) return
    const ask = askFor(choice)
    if (ask.kind === 'chargeNow') await this.#chargeNow(lp, this.speed(lp))
    else if (ask.kind === 'pause') await this.#follow('hold', lp.id, ask, OP_LOADPOINT_HOLD, { id: lp.id, power_w: 0, hold_s: 0 })
    else await this.#follow('hold', lp.id, ask, OP_LOADPOINT_HOLD, { id: lp.id, clear: true })
    await this.#reread()
  }

  async #chargeNow(lp: Loadpoint, amps: number): Promise<Result> {
    const phases = chargeCurrent(lp).phases
    return this.#follow('hold', lp.id, { kind: 'chargeNow' }, OP_LOADPOINT_HOLD, {
      id: lp.id,
      power_w: ampsToWatts(lp, amps),
      hold_s: 0,
      phase_mode: phases === 1 ? '1p' : '3p',
    })
  }

  /** A speed let go on the slider: a running Charge now moves at once; otherwise the next one starts at it. */
  async setSpeed(lp: Loadpoint, amps: number): Promise<void> {
    const range = chargeCurrent(lp)
    const a = Math.min(range.maxA, Math.max(range.minA, Math.round(amps)))
    this.speedChosen = { ...this.speedChosen, [lp.id]: a }
    if (!isHolding(lp) || this.sending('hold') || a === this.speed(lp)) return
    this.#speedWanted = a
    try {
      await this.#chargeNow(lp, a)
    } finally {
      this.#speedWanted = null
    }
    await this.#reread()
  }

  /** "Only spare solar": the car's own choice, or the charger's on a box without cars. */
  async setSurplusOnly(lp: Loadpoint | null, car: Car | null, on: boolean): Promise<void> {
    if (this.sending('surplus')) return
    const ask: Ask = { kind: 'surplusOnly', on }
    if (car) await this.#follow('surplus', car.id, ask, OP_CAR_GOAL_SET, { id: car.id, surplus_only: on }, surplusRefusal)
    else if (lp && this.keepsCars) await this.#follow('surplus', lp.id, ask, OP_CAR_GOAL_SET, { charger_id: lp.id, surplus_only: on }, surplusRefusal)
    else if (lp) await this.#follow('surplus', lp.id, ask, OP_LOADPOINT_SURPLUS_ONLY_SET, { id: lp.id, surplus_only: on }, surplusRefusal)
    await this.#reread()
  }

  /** Let the home battery charge the car for a while, keeping at least `reservePct`. */
  async startBoost(lp: Loadpoint, reservePct: number, durationS: number): Promise<void> {
    if (this.sending('boost')) return
    const r = await this.#follow('boost', lp.id, { kind: 'boost', on: true }, OP_LOADPOINT_BOOST,
      { id: lp.id, duration_s: durationS, min_battery_soc_pct: reservePct }, boostRefusal)
    if (r.kind === 'applied') {
      this.#patch(lp.id, { boostActive: true, boostExpiresAtMs: Date.now() + durationS * 1000, boostReservePct: reservePct, boostStopReason: null })
    }
    await this.#reread()
  }

  async stopBoost(lp: Loadpoint): Promise<void> {
    if (this.sending('boost')) return
    const r = await this.#follow('boost', lp.id, { kind: 'boost', on: false }, OP_LOADPOINT_BOOST, { id: lp.id, cancel: true }, boostRefusal)
    if (r.kind === 'applied') this.#patch(lp.id, { boostActive: false, boostExpiresAtMs: null, boostStopReason: 'cancelled' })
    await this.#reread()
  }

  /**
   * The goal, saved with one Save: the car's own (`car.goal.set`) on a box
   * that keeps cars, the charger's schedule in one PUT on one without.
   */
  async saveGoal(lp: Loadpoint | null, car: Car | null, socPct: number, clock: number, recurring: boolean, days: number): Promise<void> {
    this.goalSaveFor = car?.id ?? lp?.id ?? null
    if (!(clock >= 0 && clock < 1440)) { this.goalSave = { kind: 'failed', help: 'Choose a valid ready time.' }; return }
    if (!(socPct >= 10 && socPct <= 100)) { this.goalSave = { kind: 'failed', help: 'Choose a charge target from 10 to 100 %.' }; return }
    if (recurring && (days & 0x7f) === 0) { this.goalSave = { kind: 'failed', help: 'Choose at least one day.' }; return }
    if (car) {
      await this.#carGoal(car, {
        target: socPct / 100,
        ready_by_min: clock,
        days: goalDays(recurring, days),
        finish_at_limit: car.goal?.finishAtLimit === true && socPct >= 100,
      }, 'saved')
      return
    }
    if (!lp) return
    this.goalSave = { kind: 'saving' }
    const hhmm = `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`
    try {
      await callBox(this.#site, {
        method: 'PUT',
        path: `/api/loadpoints/${encodeURIComponent(lp.id)}/schedule`,
        body: {
          soc: socPct / 100,
          // The household clock; an older box reads only the UTC minute.
          time_of_day_min: clock,
          time_of_day_min_utc: localInputToUtcMinutes(hhmm),
          recurring,
          days: !recurring || (days & 0x7f) === 0x7f ? 0 : days & 0x7f,
          surplus_unlock_bat_soc: (lp.schedule?.surplusUnlockPct ?? 0) / 100,
        },
      })
      this.goalSave = { kind: 'saved' }
    } catch (err) {
      this.goalSave = { kind: 'failed', help: err instanceof BoxApiError ? err.help : 'That did not go through. Try again.' }
    }
    await this.#reread()
  }

  async removeGoal(lp: Loadpoint | null, car: Car | null): Promise<void> {
    this.goalSaveFor = car?.id ?? lp?.id ?? null
    if (car) {
      await this.#carGoal(car, { clear: true }, 'removed')
      return
    }
    if (!lp) return
    this.goalSave = { kind: 'saving' }
    try {
      await callBox(this.#site, { method: 'DELETE', path: `/api/loadpoints/${encodeURIComponent(lp.id)}/schedule` })
      // The DELETE confirms the removal even if the reread fails.
      this.#patch(lp.id, { schedule: null, targetSocPct: null })
      this.goalSave = { kind: 'removed' }
    } catch (err) {
      this.goalSave = { kind: 'failed', help: err instanceof BoxApiError ? err.help : 'That did not go through. Try again.' }
    }
    await this.#reread()
  }

  async #carGoal(car: Car, args: Record<string, unknown>, done: 'saved' | 'removed'): Promise<void> {
    this.goalSave = { kind: 'saving' }
    try {
      const r = await this.#site.command(OP_CAR_GOAL_SET, { id: car.id, ...args })
      this.goalSave = r.state === 'applied' ? { kind: done }
        : r.state === 'unconfirmed' ? { kind: 'failed', help: 'FTW received it but has not confirmed the result yet.' }
        : { kind: 'failed', help: carRefusal(r) }
    } catch (err) {
      this.goalSave = { kind: 'failed', help: failure(err) }
    }
    await this.#reread()
  }

  // ---------- Which car? ----------

  /**
   * One tap names the car on a charger, or none of them for a visitor. The
   * tap names the plug-in, so the box refuses it once the car has left.
   */
  async choose(lp: Loadpoint, carId: string | null): Promise<void> {
    const session = lp.session
    if (!session) return
    const standing = this.choice[lp.id]
    if (standing && standing.result === null) return
    const id = lp.id
    const want = carId ?? ''
    this.#clear(`choice ${id}`)
    this.choice = { ...this.choice, [id]: { carId: want, acked: false, result: null } }
    const mine = () => this.choice[id]?.carId === want
    let result: Choice['result']
    try {
      const r = await this.#site.command(OP_SESSION_CAR_SET, { id, session, car_id: want }, [], () => {
        if (mine()) this.choice = { ...this.choice, [id]: { ...this.choice[id]!, acked: true } }
      })
      result = r.state === 'applied' ? { kind: 'applied' } : r.state === 'unconfirmed' ? { kind: 'unconfirmed' } : { kind: 'refused', why: carRefusal(r) }
    } catch (err) {
      result = { kind: 'refused', why: failure(err) }
    }
    if (!mine()) return
    this.choice = { ...this.choice, [id]: { carId: want, acked: true, result } }
    if (result.kind === 'applied') {
      this.#later(`choice ${id}`, DONE_SHOWN_MS, () => {
        const { [id]: _gone, ...rest } = this.choice
        this.choice = rest
      })
    }
    // The box planned again for the car it now has; read what it says.
    await this.#reread()
  }

  // ---------- the owner's list ----------

  /** Add a car with the id this phone mints. A try after one the box did not confirm keeps the id. */
  async add(name: string, capacityWh: number): Promise<void> {
    const id = this.#addingId ?? mintCarId()
    this.#addingId = id
    const args: Record<string, unknown> = { id, name: name.trim() }
    if (capacityWh > 0) args['capacity_wh'] = Math.round(capacityWh)
    await this.#listOp(NEW_CAR, OP_CAR_ADD, args, false)
  }

  /** Change what the box knows about a car: what is left out stays. */
  async update(car: Car, change: { name?: string; capacityWh?: number; sources?: string[] }): Promise<void> {
    const args: Record<string, unknown> = { id: car.id }
    if (change.name !== undefined) args['name'] = change.name.trim()
    if (change.capacityWh !== undefined) args['capacity_wh'] = Math.round(Math.max(0, change.capacityWh))
    if (change.sources !== undefined) args['sources'] = change.sources
    if (Object.keys(args).length === 1) return
    await this.#listOp(car.id, OP_CAR_UPDATE, args, false)
  }

  /** Remove a car. The box keeps its id as removed, and a session on it becomes a visitor's. */
  async remove(car: Car): Promise<void> {
    await this.#listOp(car.id, OP_CAR_REMOVE, { id: car.id }, true)
  }

  async #listOp(key: string, op: string, args: Record<string, unknown>, removing: boolean): Promise<void> {
    this.#clear(`edit ${key}`)
    this.edit = { ...this.edit, [key]: { kind: 'saving' } }
    let next: Edit
    try {
      const r = await this.#site.command(op, args)
      if (r.state === 'applied') {
        next = { kind: removing ? 'removed' : 'saved' }
        if (key === NEW_CAR) this.#addingId = null
        if (removing) this.cars = this.cars.filter((c) => c.id !== key)
      } else {
        next = r.state === 'unconfirmed'
          ? { kind: 'failed', help: 'FTW received it but has not confirmed the result yet.' }
          : { kind: 'failed', help: listRefusal(r) }
      }
    } catch (err) {
      next = { kind: 'failed', help: failure(err) }
    }
    this.edit = { ...this.edit, [key]: next }
    if (next.kind !== 'failed') {
      this.#later(`edit ${key}`, DONE_SHOWN_MS, () => {
        const { [key]: _gone, ...rest } = this.edit
        this.edit = rest
      })
    }
    await this.loadCars().catch(() => {})
    if (removing) await this.loadpoints.loadChargers().catch(() => {})
  }

  #clear(key: string): void {
    const t = this.#clears.get(key)
    if (t) clearTimeout(t)
    this.#clears.delete(key)
  }

  #later(key: string, ms: number, run: () => void): void {
    this.#clear(key)
    this.#clears.set(key, setTimeout(() => {
      this.#clears.delete(key)
      run()
    }, ms))
  }

  /**
   * MEASURED: lane 0 shows the car doing what was asked, live, once the box
   * has the command. Lane 0 has one car figure for every charger, so only a
   * home with one charger lights it.
   */
  notice(evW: number | undefined, live: boolean, nowMs: number): void {
    const s = this.steps.hold
    const points = this.loadpoints.points
    if (!live || evW === undefined || points.length !== 1 || !s || s.id !== points[0]!.id) return
    const st = s.step
    if (!st.acked || st.measured || st.result?.kind === 'refused' || st.result?.kind === 'superseded') return
    const planned = (this.loadpoints.windows[s.id] ?? []).some((w) => w.fromMs <= nowMs && nowMs < w.toMs)
    if (!measuresAsk(st.ask, evW, planned)) return
    this.#put('hold', s.id, { ...st, measured: true })
    if (st.result?.kind === 'applied') this.#fadeLater('hold', DONE_SHOWN_MS)
  }

  // ---------- following one command ----------

  /** One command, written under its control at every stage: sent, received, and what the box did or why not. */
  async #follow(control: Control, id: string, ask: Ask, op: string, args: Record<string, unknown>,
    refuse: (r: CmdResult) => string = refusal): Promise<Result> {
    const t = this.#fades.get(control)
    if (t) clearTimeout(t)
    this.#fades.delete(control)
    const mine = step(ask)
    this.#put(control, id, mine)
    const current = () => {
      const s = this.steps[control]
      return s && s.id === id && s.step.ask === ask ? s.step : null
    }
    let result: Result
    let answered = false
    try {
      const r = await this.#site.command(op, args, [], () => {
        const now = current()
        if (now && !now.acked) this.#put(control, id, { ...now, acked: true })
      })
      answered = true
      const observed = r.observed?.value ?? null
      result = r.state === 'applied' ? { kind: 'applied', observed }
        : r.state === 'superseded' ? { kind: 'superseded', observed }
        : r.state === 'unconfirmed' ? { kind: 'unconfirmed', note: r.error ? refuse(r) : null }
        : { kind: 'refused', why: refuse(r) }
    } catch (err) {
      result = { kind: 'refused', why: failure(err) }
    }
    const now = current()
    if (!now) return result
    // An answer, of any kind, means the box had it.
    this.#put(control, id, { ...now, acked: now.acked || answered, result })
    if (result.kind === 'applied') {
      const waits = control === 'hold' && !now.measured
      this.#fadeLater(control, waits ? MEASURE_WAIT_MS : DONE_SHOWN_MS)
    }
    return result
  }

  #put(control: Control, id: string, s: Step): void {
    this.steps = { ...this.steps, [control]: { id, step: s } }
  }

  /** A settled success leaves after `ms`, unless another command took its place. */
  #fadeLater(control: Control, ms: number): void {
    const s = this.steps[control]
    if (!s || s.step.result?.kind !== 'applied') return
    const prev = this.#fades.get(control)
    if (prev) clearTimeout(prev)
    this.#fades.set(control, setTimeout(() => {
      this.#fades.delete(control)
      if (this.steps[control]?.step.ask === s.step.ask) {
        const { [control]: _gone, ...rest } = this.steps
        this.steps = rest
      }
    }, ms))
  }

  /** One charger as the box confirmed it, until the next read says the rest. */
  #patch(id: string, change: Partial<Loadpoint>): void {
    this.loadpoints.points = this.loadpoints.points.map((lp) => (lp.id === id ? { ...lp, ...change } : lp))
  }

  /** The box's account is the truth to repaint from, after any command. */
  async #reread(): Promise<void> {
    await Promise.all([
      this.loadpoints.loadChargers().catch(() => {}),
      this.keepsCars ? this.loadCars().catch(() => {}) : Promise.resolve(),
    ])
    refreshCharging(this.#site)
  }
}

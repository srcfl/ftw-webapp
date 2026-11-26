/* The cars a box with `der.car` keeps, as the simulator plays them
 * (docs/cars.md in srcfl/ftw).
 *
 * A car belongs to its owner and visits the carport. Each keeps its own
 * level, goal and sources. A plug-in is a session: the car's own source
 * names it, or the only car does, or the box asks which car it is and waits
 * for `session.car.set`. A car that leaves keeps the level it had. The
 * iPhone demo's SimulatedCars, cut to what the web app draws.
 *
 * A peer, not a mock: the car ops are refused with the box's codes and
 * reasons, so the words the app says about a refusal meet the real thing.
 */

import { OP_CAR_ADD, OP_CAR_GOAL_SET, OP_CAR_REMOVE, OP_CAR_SOC_SET, OP_CAR_UPDATE, OP_SESSION_CAR_SET } from '$lib/protocol/messages'

export interface SimGoal {
  targetPermille: number
  readyByMin: number
  /** ISO weekday mask, Monday in bit 0. 0 is once, 127 every day. */
  days: number
  finishAtLimit: boolean
}

export interface SimCar {
  id: string
  name: string
  make: string
  capacityWh: number
  socPermille: number | null
  /** vehicle, manual or assumed. */
  socSource: string
  /** When the car reported the level or someone set it. */
  readAtMs: number | null
  chargeLimitPermille: number | null
  goal: SimGoal | null
  surplusOnly: boolean
  sources: string[]
}

/** The carport's plug-in, as a box with cars keeps it. */
export interface SimSession {
  id: string
  /** Empty while the box does not know which car this is. */
  carId: string
  /** One of the registry's car_identified_by. */
  by: string
  choose: string[]
}

export interface SimCarResult {
  state: 'applied' | 'rejected'
  error?: { code: string; args?: Record<string, unknown> }
  observed?: number
}

export const SIM_MODEL_Y = '6f1d2a3b4c5d6e7f8091a2b3c4d5e6f7'
export const SIM_ZOE = '0a1b2c3d4e5f60718293a4b5c6d7e8f9'

/** The only charger the simulated house has. */
const CHARGER = 'carport'
/** A car with a source of its own reports its level this often while plugged in. */
const REPORT_MS = 10 * 60_000

/**
 * Two cars, as the iPhone's demo keeps them: a Model Y that says itself when
 * it is plugged in, and a Zoe that is away with a level someone set three
 * hours ago.
 */
export function twoCars(nowMs: number): SimCar[] {
  return [
    {
      id: SIM_MODEL_Y, name: 'Model Y', make: 'Tesla', capacityWh: 76_000,
      socPermille: 720, socSource: 'vehicle', readAtMs: nowMs - 67 * 60_000, chargeLimitPermille: 800,
      goal: { targetPermille: 800, readyByMin: 7 * 60, days: 0x7f, finishAtLimit: false },
      surplusOnly: false, sources: ['tesla-ha'],
    },
    {
      id: SIM_ZOE, name: 'Zoe', make: 'Renault', capacityWh: 52_000,
      socPermille: 450, socSource: 'manual', readAtMs: nowMs - 3 * 3_600_000, chargeLimitPermille: null,
      goal: null, surplusOnly: false, sources: [],
    },
  ]
}

const isId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id)

export class SimCars {
  list: SimCar[]
  /** The ids an owner removed, as the box keeps them. */
  removed: string[] = []
  /** The plug-in on the carport, or null with the cable out. */
  session: SimSession | null = null
  #sessions = 0
  /** The console asked that a plug-in be one the box asks about. */
  #ask = false

  constructor(list: SimCar[]) {
    this.list = list.map((c) => ({ ...c, sources: [...c.sources] }))
  }

  /**
   * The cable as the box reads it now. A new plug-in is named by a car's own
   * source, by the only car, or asked about; the car that leaves keeps its
   * level.
   */
  cable(pluggedIn: boolean, nowMs: number): void {
    if (!pluggedIn) {
      const left = this.#plugged()
      if (left) this.#report(left, nowMs)
      this.session = null
      return
    }
    const on = this.#plugged()
    if (on) this.#report(on, nowMs)
    if (this.session) return
    this.#sessions += 1
    const own = this.#ask ? undefined : this.list.find((c) => c.sources.length > 0)
    const only = !this.#ask && this.list.length === 1 ? this.list[0]! : null
    const named = own ?? only
    this.session = {
      id: `s${this.#sessions}`,
      carId: named?.id ?? '',
      by: own ? 'car' : only ? 'only' : this.list.length ? 'asking' : 'none',
      choose: named ? [] : this.list.slice(0, 4).map((c) => c.id),
    }
  }

  /**
   * From the console: the plug-in asks which car it is, as with two cars and
   * no answer. With the cable out, the next plug-in asks.
   */
  ask(): void {
    this.#ask = true
    if (!this.session) return
    this.session = { ...this.session, carId: '', by: 'asking', choose: this.list.slice(0, 4).map((c) => c.id) }
  }

  /** The car on the carport, when the box knows which. */
  #plugged(): SimCar | null {
    const id = this.session?.carId
    return id ? (this.list.find((c) => c.id === id) ?? null) : null
  }

  /** A car with a source of its own reports its level while it is plugged in. */
  #report(car: SimCar, nowMs: number): void {
    if (car.sources.length === 0 || car.socSource === 'manual') return
    car.socSource = 'vehicle'
    car.readAtMs = Math.floor(nowMs / REPORT_MS) * REPORT_MS
  }

  /** The goal of the car on the carport, which is what the charger plans for. */
  pluggedGoal(): SimGoal | null {
    return this.#plugged()?.goal ?? null
  }

  /** The car on the carport, when the box knows which. */
  pluggedCar(): SimCar | null {
    return this.#plugged()
  }

  /** `GET /api/cars`. A caller without ftw.cars.read sees no sources, size or make. */
  answer(nowMs: number, full: boolean): Record<string, unknown> {
    const cars = this.list.map((c) => {
      const w: Record<string, unknown> = {
        id: c.id,
        name: c.name,
        energy_since_wh: 0,
        soc_estimate: c.socSource === 'assumed',
        surplus_only: c.surplusOnly,
      }
      if (full) {
        w['make'] = c.make
        w['capacity_wh'] = c.capacityWh
        w['sources'] = c.sources
      }
      if (c.socPermille !== null) w['soc_permille'] = c.socPermille
      if (c.socSource) w['soc_source'] = c.socSource
      if (c.readAtMs !== null && c.socSource !== 'assumed') w['soc_age_s'] = Math.max(0, Math.round((nowMs - c.readAtMs) / 1000))
      if (c.chargeLimitPermille !== null) w['charge_limit_permille'] = c.chargeLimitPermille
      if (c.goal) {
        w['goal'] = {
          target_permille: c.goal.targetPermille,
          ready_by_min: c.goal.readyByMin,
          days: c.goal.days,
          finish_at_limit: c.goal.finishAtLimit,
        }
      }
      return w
    })
    return { cars, removed: this.removed.map((id) => ({ id })), ...(full ? {} : { redacted: true }) }
  }

  /**
   * The carport's car fields on `GET /api/loadpoints`, and its level as the
   * session's car has it. An unnamed car's level is unknown, with no number.
   */
  chargerFields(pluggedIn: boolean): Record<string, unknown> {
    const s = this.session
    if (!pluggedIn || !s) return {}
    const out: Record<string, unknown> = { session: s.id, car_identified_by: s.by }
    if (s.carId) out['car_id'] = s.carId
    if (s.choose.length) out['choose'] = s.choose
    const car = this.#plugged()
    if (!car) return { ...out, soc_source: 'unknown', current_soc: null }
    if (car.socPermille === null) return out
    return {
      ...out,
      current_soc: car.socPermille / 1000,
      soc_source: car.socSource === 'vehicle' ? 'vehicle' : car.socSource === 'assumed' ? 'assumed' : 'inferred',
      vehicle_capacity_wh: car.capacityWh,
    }
  }

  /** The car ops, as Core answers them on a box that keeps cars. */
  act(op: string, args: Record<string, unknown>, nowMs: number): SimCarResult {
    const refuse = (code: string, reason?: string): SimCarResult => ({ state: 'rejected', error: { code, args: { op, ...(reason ? { reason } : {}) } } })
    const id = typeof args['id'] === 'string' ? args['id'] : ''
    const car = this.list.find((c) => c.id === id)
    switch (op) {
      case OP_SESSION_CAR_SET: {
        if (id !== CHARGER) return refuse('E_NOT_FOUND', 'charger')
        if (!this.session || args['session'] !== this.session.id) return refuse('E_PRECONDITION', 'session')
        const want = typeof args['car_id'] === 'string' ? args['car_id'] : ''
        if (want && !this.list.some((c) => c.id === want)) return refuse('E_NOT_FOUND', 'car')
        this.session = { ...this.session, carId: want, by: want ? 'tap' : 'none', choose: [] }
        return { state: 'applied' }
      }
      case OP_CAR_SOC_SET: {
        if (!car) return refuse('E_NOT_FOUND', 'car')
        const soc = args['soc']
        if (typeof soc !== 'number' || soc < 0 || soc > 1) return refuse('E_UNKNOWN_OP')
        car.socPermille = Math.round(soc * 1000)
        car.socSource = 'manual'
        car.readAtMs = nowMs
        return { state: 'applied', observed: soc }
      }
      case OP_CAR_GOAL_SET: {
        if (!id && args['charger_id'] !== undefined) {
          // A session whose car the box does not know: its own choice of
          // spare solar until unplug, never a car's.
          if (args['charger_id'] !== CHARGER) return refuse('E_NOT_FOUND', 'charger')
          if (!this.session || this.session.carId) return refuse('E_PRECONDITION', 'session')
          return { state: 'applied' }
        }
        if (!car) return refuse('E_NOT_FOUND', 'car')
        // As Core: the goal moves only when one is given or cleared, so
        // `surplus_only` alone leaves it as it is.
        if (args['clear'] === true) car.goal = null
        const target = args['target']
        const ready = args['ready_by_min']
        if (typeof target === 'number' && typeof ready === 'number') {
          car.goal = {
            targetPermille: Math.round(target * 1000),
            readyByMin: Math.round(ready),
            days: typeof args['days'] === 'number' ? args['days'] & 0x7f : 0,
            finishAtLimit: args['finish_at_limit'] === true,
          }
        }
        if (typeof args['surplus_only'] === 'boolean') car.surplusOnly = args['surplus_only']
        return { state: 'applied' }
      }
      case OP_CAR_ADD: {
        if (!isId(id)) return refuse('E_PRECONDITION', 'invalid')
        const name = typeof args['name'] === 'string' ? args['name'] : ''
        if (car) {
          car.name = name
          return { state: 'applied' }
        }
        if (this.list.length >= 32) return refuse('E_CAP_EXCEEDED', 'cars')
        const capacity = typeof args['capacity_wh'] === 'number' ? args['capacity_wh'] : 60_000
        this.list = [...this.list, { id, name, make: '', capacityWh: capacity, socPermille: null, socSource: '', readAtMs: null, chargeLimitPermille: null, goal: null, surplusOnly: false, sources: [] }]
        this.removed = this.removed.filter((r) => r !== id)
        return { state: 'applied' }
      }
      case OP_CAR_UPDATE: {
        if (!car) return refuse('E_NOT_FOUND', 'car')
        if (typeof args['name'] === 'string') car.name = args['name']
        if (typeof args['capacity_wh'] === 'number') car.capacityWh = args['capacity_wh']
        if (Array.isArray(args['sources'])) car.sources = args['sources'].filter((s): s is string => typeof s === 'string')
        return { state: 'applied' }
      }
      case OP_CAR_REMOVE: {
        if (!car) return refuse('E_NOT_FOUND', 'car')
        this.list = this.list.filter((c) => c.id !== id)
        this.removed = [...this.removed, id]
        if (this.session?.carId === id) this.session = { ...this.session, carId: '', by: 'none', choose: [] }
        return { state: 'applied' }
      }
      default:
        return refuse('E_UNKNOWN_OP')
    }
  }
}

/* Box simulator.
 *
 * Speaks the wire protocol and can be forced into every failure state the
 * client has to handle. Roughly two thirds of the client's behaviour is
 * failure semantics — booting, a driver going quiet, access revoked
 * mid-session, a precondition failing, a command the hardware never confirms,
 * an app too old for the box. None of that can be reproduced on demand
 * against real hardware, so none of it would get tested without this.
 *
 * It is deliberately a peer, not a mock: it holds its own state, enforces
 * its own rules and answers frames. Tests drive it through the same wire the
 * app uses, so a test passing here means the protocol works, not that a stub
 * agreed with itself.
 */

import { encodeFrame, decodeFrame, LANE_CONTROL, LANE_BULK, bulkBucketFor, type Frame } from '$lib/protocol/frame'
import {
  PROTO_MAX,
  PROTO_FLOOR,
  MISSING_SAMPLE,
  type Hello,
  type HelloOk,
  type Sub,
  type Snap,
  type Cmd,
  type SourceWire,
  type HistQuery,
  type HistChunk,
  type HistEnd,
  type PriceQuery,
  type PriceSlot,
  type Prices,
  type SiteMode,
  type ModeInfo,
  type ApiReq,
  type ApiHead,
  type ApiChunk,
  type ApiEnd,
  type Role,
  ROLE_OWNER,
  API_CHUNK_BYTES,
  API_MAX_BYTES,
  OP_PLANNER_PREFS_SET,
  OP_SITE_TIME_ZONE_PROPOSE,
  OP_SET_MODE,
  OP_BATTERY_HOLD,
  OP_LOADPOINT_HOLD,
  OP_LOADPOINT_BOOST,
  OP_LOADPOINT_SOC_SET,
  OP_LOADPOINT_SURPLUS_ONLY_SET,
  OP_CAR_GOAL_SET,
  OP_CAR_SOC_SET,
  OP_SESSION_CAR_SET,
  OP_CAR_ADD,
  OP_CAR_UPDATE,
  OP_CAR_REMOVE,
  carriesOverSession,
  isRetryable,
  type Plan,
} from '$lib/protocol/messages'
import { SAFETY_K_DEFAULT, clampSafetyK, trustFromSafetyK, type BatteryExport } from '$lib/format/plan-prefs'
import { SimApi, evPluggedIn } from './api'
import { SimCars, type SimCar } from './cars'
import { SimUpdate } from './update'
import { roleHasScope, ROLE_SCOPES, CAP_CLOUD_TUN, CAP_DER_CAR } from '$lib/protocol/contract'
import { buildPlan, priceAt, importTotalMinor, SIM_VAT_PCT } from './planner'
import {
  RESOLUTIONS,
  DEFAULT_MAX_POINTS,
  planQuery,
  packColumns,
  etagOf,
} from '$lib/protocol/history'
import type { SourceState } from '$lib/protocol/types'
import {
  DAY_ANCHOR_PERMILLE,
  DEFAULT_HOUSE,
  sample,
  stepSoc,
  type HouseConfig,
  type Reading,
} from './energy'
// One FID table, shared with the client. The simulator briefly kept its
// own copy, which is exactly the drift contract/registry.yaml exists to
// prevent — field 10 landed in one and not the other.
import { FID } from '$lib/format/explanation'

export interface SimFaults {
  /** Still starting. Answers hello with boot progress, refuses subscriptions. */
  booting: boolean
  /** Force a source into a non-live state, by source id. */
  sourceStates: Partial<Record<string, SourceState>>
  /** Reject every command's preconditions. */
  failPreconditions: boolean
  /** Ack commands but never confirm them, so the client hits unconfirmed. */
  neverConfirm: boolean
  /** Highest protocol the box will speak. Set to 0 to force floor mode. */
  maxProto: number
  /** Drop this fraction of outgoing telemetry frames. */
  frameLossRate: number
  /**
   * A window the box recorded nothing for — a driver outage, a power cut.
   *
   * History with holes in it is the normal case, not the exotic one, and a
   * chart that interpolates across one is inventing readings. This switch is
   * how that gets seen rather than only asserted.
   */
  histOutage: { fromMs: number; toMs: number } | null
  /**
   * The planner could not run and the box fell back.
   *
   * Distinct from having no plan: "nothing is scheduled" and "we do not know
   * what is scheduled" are different sentences, and only one of them is true
   * here.
   */
  planStale: boolean
  /**
   * Fields laid over the battery's row in control_feedback, to see a verdict
   * the simulated house never reaches by itself:
   * `ftwSim.fault({ batteryControl: { status: 'limited', reason: 'learned_limit', ... } })`.
   */
  batteryControl: Record<string, unknown> | null
  /**
   * The share of each day the box knew the home's use, 0 to 1. Core
   * compares only that time (srcfl/ftw#2144), so the savings read partial
   * below 0.95 with every price in place: `ftwSim.fault({ homeKnownShare: 0.62 })`.
   */
  homeKnownShare: number
}

export const NO_FAULTS: SimFaults = {
  booting: false,
  sourceStates: {},
  failPreconditions: false,
  neverConfirm: false,
  maxProto: PROTO_MAX,
  frameLossRate: 0,
  histOutage: null,
  planStale: false,
  batteryControl: null,
  homeKnownShare: 1,
}


const SRC = {
  METER: 'meter.p1',
  PV: 'inverter.sungrow',
  BATTERY: 'battery.sungrow',
} as const

const DICT: Snap['dict'] = {
  [FID.MODE]: { name: 'mode', unit: null, srcId: null },
  [FID.GRID_W]: { name: 'grid_w', unit: 'W', srcId: SRC.METER },
  [FID.PV_W]: { name: 'pv_w', unit: 'W', srcId: SRC.PV },
  [FID.BATTERY_W]: { name: 'battery_w', unit: 'W', srcId: SRC.BATTERY },
  [FID.BATTERY_SOC]: { name: 'battery_soc', unit: 'permille', srcId: SRC.BATTERY },
  [FID.LOAD_W]: { name: 'load_w', unit: 'W', srcId: SRC.METER },
  // Present because the simulated site has a charger. No single source —
  // several chargers can feed the sum — matching the box's dictionary.
  [FID.EV_W]: { name: 'ev_w', unit: 'W', srcId: null },
}

/** Series the box can serve, named as in contract/registry.yaml. */
const HIST_SERIES: Record<string, (r: Reading) => number> = {
  grid_w: (r) => r.gridW,
  pv_w: (r) => r.pvW,
  battery_w: (r) => r.batteryW,
  load_w: (r) => r.loadW,
  battery_soc: (r) => Math.round(r.batterySocPermille),
}

const DAY_MS = 86_400_000

/**
 * State of charge history is re-anchored at each UTC midnight.
 *
 * The constant lives in energy.ts because the daily totals served over the
 * API passthrough re-anchor on the same value. A house that charged one
 * amount on the chart and another in the day's figure is two houses.
 */
const HIST_DAY_ANCHOR_PERMILLE = DAY_ANCHOR_PERMILLE


/**
 * FTW's mode catalogue, copied from control.ModeCatalog() in
 * go/internal/control/modes_catalog.go.
 *
 * Verbatim, including the wording — the point of this simulator is to behave
 * like the box, and a paraphrase here would let the app be built against
 * modes that do not exist.
 */
const MODE_CATALOG: ModeInfo[] = [
  {
    key: 'planner_passive_arbitrage',
    label: 'Passive arbitrage',
    tooltip:
      'Charge from the cheapest available source (PV when sunny, grid during cheap hours). Never exports from battery.',
    tier: 'primary',
  },
  {
    key: 'planner_arbitrage',
    label: 'Active arbitrage',
    tooltip:
      'Full price arbitrage \u2014 charge cheap, discharge into expensive hours (battery may export to grid).',
    tier: 'primary',
  },
  {
    key: 'idle',
    label: 'Stop batteries',
    tooltip:
      "Hold every battery at 0 W for as long as this mode is on, so none of them drifts back to the inverter's own behaviour. Fuse protection still applies: a battery discharges if the site is about to trip its main fuse. EV charging and PV curtailment carry on \u2014 stop those on their own controls.",
    tier: 'advanced',
  },
  {
    key: 'self_consumption',
    label: 'Self (manual)',
    tooltip: 'Manual self-consumption \u2014 PI chases grid target, no plan.',
    tier: 'advanced',
  },
  {
    key: 'peak_shaving',
    label: 'Peak',
    tooltip: 'Limit grid import to the configured peak limit.',
    tier: 'advanced',
  },
  {
    key: 'charge',
    label: 'Charge',
    tooltip: 'Force full charge regardless of price.',
    tier: 'advanced',
  },
  {
    key: 'planner_self',
    label: 'Planner (self)',
    tooltip: 'Forecast-driven self-consumption \u2014 never grid-charges, never exports.',
    tier: 'hidden',
  },
  {
    key: 'planner_cheap',
    label: 'Planner (cheap)',
    tooltip: 'Forecast-driven \u2014 grid-charges during cheap hours, never exports.',
    tier: 'hidden',
  },
]

const MODE_KEYS = MODE_CATALOG.map((m) => m.key)

/** FTW's default. */
const DEFAULT_MODE: SiteMode = 'planner_passive_arbitrage'

/**
 * What each operation demands, as the box's own `defaultOps()` declares it.
 *
 * The scope was declared there and never checked — the dispatcher validated
 * the id, the expiry, the revision and the guards, and never once looked at
 * what the grant carried. Checking it is what makes a viewer a viewer, and it
 * belongs before the site's state is read, so a refused command never reaches
 * the dispatch boundary at all.
 */
const OP_SCOPES: Record<string, string> = {
  [OP_SET_MODE]: 'ftw.mode.write',
  [OP_PLANNER_PREFS_SET]: 'ftw.mode.write',
  [OP_SITE_TIME_ZONE_PROPOSE]: 'ftw.setup.write',
  [OP_BATTERY_HOLD]: 'ftw.dispatch.write',
  [OP_LOADPOINT_HOLD]: 'ftw.dispatch.write',
  [OP_LOADPOINT_BOOST]: 'ftw.dispatch.write',
  [OP_LOADPOINT_SOC_SET]: 'ftw.dispatch.write',
  [OP_LOADPOINT_SURPLUS_ONLY_SET]: 'ftw.dispatch.write',
  [OP_CAR_GOAL_SET]: 'ftw.dispatch.write',
  [OP_CAR_SOC_SET]: 'ftw.dispatch.write',
  [OP_SESSION_CAR_SET]: 'ftw.dispatch.write',
  [OP_CAR_ADD]: 'ftw.cars.write',
  [OP_CAR_UPDATE]: 'ftw.cars.write',
  [OP_CAR_REMOVE]: 'ftw.cars.write',
}

/**
 * The car ops. A simulated box given no cars does not claim der.car, so it
 * answers them as a box from before cars does.
 */
const CAR_OPS: readonly string[] = [
  OP_CAR_GOAL_SET,
  OP_CAR_SOC_SET,
  OP_SESSION_CAR_SET,
  OP_CAR_ADD,
  OP_CAR_UPDATE,
  OP_CAR_REMOVE,
]

const CAPS = [
  'status.core',
  'status.phases',
  'status.drivers',
  'history.5m',
  'history.1h',
  'cmd.lease',
  'cmd.precondition',
  'cmd.readback',
  'der.battery',
  // The simulated house has a charger on the carport wall, so the box says
  // so — the same claim that gates the EV panel against a real box. (No
  // apostrophes here: the contract test reads this list with a quote
  // scanner, and prose contractions read as capability names to it.)
  'der.ev',
  'plan.dispatch',
  'price.spot',
  'api.passthrough',
  // The FTW Cloud uplink, as every current box has it: the phone of the
  // owner gives it the grant that pairing accepted.
  'cloud.link',
]

/**
 * The hour tomorrow's rates publish.
 *
 * Day-ahead markets clear in the early afternoon, so for most of a day a
 * window reaching into tomorrow genuinely ends early — which is the case
 * `stale` exists to express, and the one a real box spends every morning in.
 */
const PRICE_PUBLISH_HOUR = 14

/** Settlement slot the sim publishes. Hourly, as the Nordic day-ahead was. */
const HOUR_MS = 3_600_000

export interface SimBoxOptions {
  house?: Partial<HouseConfig>
  faults?: Partial<SimFaults>
  /** Wall clock for generating the energy shape. Injected so tests can pin it. */
  now?: () => number
  /** Ceiling the optimiser defends, in watts. */
  ceilingW?: number
  /** Keep true by default; the public in-memory demo is the sole exception. */
  requireApiStepUp?: boolean
  /**
   * The role this session's enrolment carries.
   *
   * Owner unless a test says otherwise, matching the box's migration rule: a
   * row with no role recorded is an owner, because a box updating from a
   * version that had no roles must not silently demote every paired phone.
   */
  role?: Role
  /**
   * That role expanded, as this box expands it.
   *
   * Defaults to this app's own reading of the registry, which is what a box
   * running the same registry sends. Overridden by a test that needs to be a
   * box whose table is not this app's — a newer registry, a scope moved
   * between roles — because that is the case an app expanding the role itself
   * gets wrong and cannot notice.
   */
  scopes?: string[]
  /** The zone the box runs on. A Docker box says UTC. */
  tz?: string
  /** False models a box from before hello could carry a subscription. */
  inlineSubscribe?: boolean
  cloud?: HelloOk['cloud']
  /**
   * The cars the box keeps. Given, the box lists der.car, names the car on
   * the carport and answers the car ops; absent, it is a box from before
   * cars and the charger is the car.
   */
  cars?: SimCar[]
  /**
   * Starting dispatch mode. Defaults to FTW's own default (passive
   * arbitrage). Tests that open the Plan screen already on a manual
   * fallback pass `self_consumption` so they do not have to click through
   * the disclosure first.
   */
  mode?: SiteMode
}

export class SimBox {
  readonly house: HouseConfig
  faults: SimFaults
  /** The zone hello names. */
  tz: string

  #now: () => number
  #startedAtMs: number
  #ceilingW: number

  #socPermille = 620
  #seq = 0
  #controlRev = 1
  /** The operator's manual charge hold, set through the door. Null when none. */
  #evHold: { powerW: number } | null = null
  /** The battery-boost lease, set through the door. Null when none. */
  #evBoost: { expiresAtMs: number; minBatterySoc: number } | null = null
  /**
   * Why the last boost stopped, kept until the next one starts — the box
   * keeps its terminal status the same way, and its page reads it back.
   */
  #evBoostStop: { reason: string; atMs: number } | null = null
  /**
   * The car's level as the box holds it, a fraction: the plug-in anchor
   * until an operator corrects it, which is what the box's inferred estimate
   * is. Fixed rather than climbing with the session, because what the tests
   * and the demo need is a level to prefill and to read back, not a battery
   * model.
   */
  #evSoc = 0.42
  /** PV-only charging, set through the door. */
  #evSurplusOnly = false
  #subscribed = false
  #negotiatedProto = PROTO_MAX
  #bucket: 256 | 512 = 512
  #hz: Sub['hz'] = 1
  #inlineSubscribe: boolean
  #cloud: HelloOk['cloud']
  #lastReading: Reading | null = null
  #lastSent = new Map<number, number>()
  #lastSourcesJson = ''
  #mode: SiteMode = DEFAULT_MODE
  /** Household planner prefs. The default matches Core; export starts unchecked. */
  #safetyK = SAFETY_K_DEFAULT
  #batteryExport: BatteryExport = 'unknown'
  #planRev = 1
  #role: Role
  #scopes: string[] | null
  #api: SimApi
  #cars: SimCars | null
  /** The box's updater: what it runs, what is newer, and how a run goes. */
  readonly update: SimUpdate
  /** The process is gone for a restart. Frames sent meanwhile are lost. */
  #down = false
  #restartListeners = new Set<(offMs: number) => void>()
  /**
   * The request the passthrough is serving, if any.
   *
   * Queue depth one. On the box this runs on its own goroutine per session so
   * a fifteen-second API call cannot stall inbound frames for every phone on
   * the connection; here it is a single slot for the same reason, so the app
   * meets the same refusal when it asks twice at once.
   */
  #apiBusy = false

  /** cmdId -> result, kept so a retry cannot act twice. */
  #idempotency = new Map<string, { leaseId: string; expiresAtMs: number }>()

  #out = new Set<(frame: Uint8Array) => void>()

  constructor(opts: SimBoxOptions = {}) {
    this.house = { ...DEFAULT_HOUSE, ...opts.house }
    this.faults = { ...NO_FAULTS, ...opts.faults }
    this.#now = opts.now ?? (() => Date.now())
    this.#startedAtMs = this.#now()
    this.#ceilingW = opts.ceilingW ?? this.house.fuseA * 230 * this.house.phases * 0.9
    this.#role = opts.role ?? ROLE_OWNER
    this.#scopes = opts.scopes ?? null
    this.#inlineSubscribe = opts.inlineSubscribe ?? true
    this.tz = opts.tz ?? 'Europe/Stockholm'
    this.#cloud = opts.cloud
    if (opts.mode && MODE_KEYS.includes(opts.mode)) this.#mode = opts.mode
    this.update = new SimUpdate(this.#now)
    this.#cars = opts.cars ? new SimCars(opts.cars) : null
    this.#api = new SimApi({
      update: this.update,
      restart: (offMs, boot) => this.restart(offMs, boot),
      house: this.house,
      now: this.#now,
      ceilingW: this.#ceilingW,
      batteryControl: () => this.faults.batteryControl,
      homeKnownShare: () => this.faults.homeKnownShare,
      ...(opts.requireApiStepUp === undefined
        ? {}
        : { requireStepUp: opts.requireApiStepUp }),
      // The API answers about the same charger the door commands: one
      // household, whichever surface asks.
      loadpointState: () => ({
        holdW: this.#evHold?.powerW ?? null,
        boost: this.#liveBoost(),
        boostStop: this.#evBoostStop,
        soc: this.#evSoc,
        surplusOnly: this.#evSurplusOnly,
      }),
      liveReading: () => this.#lastReading,
      plannerPrefs: () => this.plannerPrefsBody(),
      plan: () => this.planNow(),
      cars: () => this.#cars,
    })
  }

  /** The cars this box keeps, or null for a box from before cars. The console drives them: `ftwSim.box.cars?.ask()`. */
  get cars(): SimCars | null {
    return this.#cars
  }

  /**
   * GET /api/planner/prefs, in the box's shape.
   *
   * mapped_mode is this simulator's answer. Callers read it; they do not
   * derive a mode from battery_export themselves.
   */
  plannerPrefsBody(): Record<string, unknown> {
    const safetyK = clampSafetyK(this.#safetyK)
    return {
      forecast_trust: trustFromSafetyK(safetyK),
      battery_export: this.#batteryExport,
      safety_k: safetyK,
      mapped_k: safetyK,
      mapped_mode: this.#batteryExport === 'allowed' ? 'planner_arbitrage' : 'planner_passive_arbitrage',
    }
  }

  get safetyK(): number {
    return clampSafetyK(this.#safetyK)
  }

  get batteryExport(): BatteryExport {
    return this.#batteryExport
  }

  /** What this session's enrolment is allowed to do. */
  get role(): Role {
    return this.#role
  }

  /**
   * Change the role mid-session, the way a role change on the box does.
   *
   * The session is not killed: a downgrade takes effect on the next request,
   * which is the only thing that makes a demotion land without cutting a
   * working connection.
   */
  setRole(role: Role): void {
    this.#role = role
  }

  /** The box's own HTTP surface, for a test that wants to look at it. */
  get api(): SimApi {
    return this.#api
  }

  /** Box uptime. Every age in the protocol is measured against this, never
   *  wall clock — a Pi reads 1970 until NTP answers. */
  get uptimeMs(): number {
    return this.#now() - this.#startedAtMs
  }

  get subscribed(): boolean {
    return this.#subscribed
  }

  get telemetryHz(): Sub['hz'] {
    return this.#hz
  }

  onFrame(handler: (frame: Uint8Array) => void): () => void {
    this.#out.add(handler)
    return () => this.#out.delete(handler)
  }

  /**
   * Hear when the box goes away for a restart, and for how long. A carrier
   * drops its wire and dials again after that, as one does in the field.
   */
  onRestart(handler: (offMs: number) => void): () => void {
    this.#restartListeners.add(handler)
    return () => this.#restartListeners.delete(handler)
  }

  /**
   * The process stops and starts again: every session drops, the box is
   * gone for `offMs`, then `boot` runs as the next Core's first act and the
   * box answers again with a fresh uptime.
   */
  restart(offMs: number, boot: () => void = () => {}): void {
    this.#down = true
    this.#subscribed = false
    // Up before any carrier dials back in, as the next Core is listening by
    // the time a phone's redial reaches it.
    setTimeout(() => {
      boot()
      this.#startedAtMs = this.#now()
      this.#down = false
    }, offMs)
    for (const listener of this.#restartListeners) listener(offMs)
  }

  /** Deliver a frame from the client. */
  receive(bytes: Uint8Array): void {
    if (this.#down) return
    let frame: Frame
    try {
      frame = decodeFrame(bytes)
    } catch (err) {
      this.#error('E_UNKNOWN_OP', isRetryable('E_UNKNOWN_OP'), { detail: String(err) })
      return
    }

    const { t, b, id } = frame.envelope

    switch (t) {
      case 'hello':
        this.#onHello(b as Hello)
        break
      case 'sub':
        this.#onSub(b as Sub)
        break
      case 'cmd':
        this.#onCmd(b as Cmd)
        break
      case 'plan.get':
        this.#onPlanGet(typeof id === 'number' ? id : 0)
        break
      case 'hist.query':
        this.#onHistQuery(id, b as HistQuery)
        break
      case 'price.get':
        this.#onPriceGet(id, b as PriceQuery)
        break
      case 'api.req':
        this.#onApiReq(id, b as ApiReq)
        break
      default:
        // Unknown types are answered, never fatal — that is what lets a newer
        // app talk to an older box.
        if (typeof id === 'number') this.#error('E_UNKNOWN_OP', isRetryable('E_UNKNOWN_OP'), { t }, id)
    }
  }

  /**
   * One moment of the house, with the operator's holds applied.
   *
   * A manual charge hold replaces what the generator would have the car
   * draw, in the same reading every consumer sees — the 1 Hz stream, the
   * snapshot, and the API's loadpoints answer must describe one household,
   * or the panel would say "charging at 11 kW" beside a still hero.
   */
  #sample(): Reading {
    const reading = sample(this.house, this.#now(), this.#socPermille, this.#ceilingW)
    if (this.#evHold) {
      const held = { ...reading, evW: this.#evHold.powerW }
      held.gridW = reading.gridW - reading.evW + held.evW
      return held
    }
    return reading
  }

  /** Advance one telemetry step. The driver of the simulation. */
  tick(stepMs = 1000): void {
    if (!this.#subscribed || this.faults.booting || this.#down) return

    const reading = this.#sample()
    this.#socPermille = stepSoc(this.house, this.#socPermille, reading.batteryW, stepMs)
    this.#lastReading = reading

    const fields: Record<string, number> = {}
    const candidate: Record<number, number> = {
      [FID.MODE]: MODE_KEYS.indexOf(this.#mode),
      [FID.GRID_W]: reading.gridW,
      [FID.PV_W]: reading.pvW,
      [FID.BATTERY_W]: reading.batteryW,
      [FID.BATTERY_SOC]: Math.round(reading.batterySocPermille),
      [FID.LOAD_W]: reading.loadW,
      [FID.EV_W]: reading.evW,
    }

    for (const [fid, value] of Object.entries(candidate)) {
      if (this.#lastSent.get(Number(fid)) !== value) {
        fields[fid] = value
        this.#lastSent.set(Number(fid), value)
      }
    }

    // Source states change rarely, so they ride along only when they move —
    // but they MUST ride along. A device going quiet mid-session is exactly
    // what the freshness model exists to show, and sending sources only in
    // the snapshot means the client never hears about it.
    const sources = this.#sources()
    const sourcesChanged = JSON.stringify(sources) !== this.#lastSourcesJson
    if (sourcesChanged) this.#lastSourcesJson = JSON.stringify(sources)

    this.#seq += 1

    // A tick is sent when nothing changed. Silence would itself be a signal:
    // it would tell the relay operator that nothing happened in the house.
    const envelope =
      Object.keys(fields).length > 0 || sourcesChanged
        ? {
            t: 'delta',
            b: {
              seq: this.#seq,
              uptimeMs: this.uptimeMs,
              fields,
              ...(sourcesChanged ? { sources, dispatchBlockedBy: this.#blockedSources() } : {}),
            },
          }
        : { t: 'tick', b: { seq: this.#seq, uptimeMs: this.uptimeMs } }

    this.#send({ lane: LANE_CONTROL, flags: 0, envelope }, this.#bucket)
  }

  /** Revoke access mid-session, fail-closed. */
  revoke(): void {
    this.#subscribed = false
    this.#send(
      { lane: LANE_CONTROL, flags: 0, envelope: { t: 'session.terminate', b: { reason: 'revoked' } } },
      this.#bucket
    )
  }

  #onHello(hello: Hello): void {
    // A hello starts a protocol session. A real Noise reconnect gets a fresh
    // handler; reset the simulator's per-session stream state to match it.
    this.#subscribed = false
    this.#seq = 0
    const boxMax = Math.min(this.faults.maxProto, PROTO_MAX)

    // Too old for full mode? Degrade, never error. A hard wall here is a
    // white screen for anyone whose service worker pinned an old bundle.
    const proto = hello.proto.max < boxMax ? Math.max(PROTO_FLOOR, hello.proto.max) : boxMax
    const inlineSub = !this.faults.booting && this.#inlineSubscribe ? hello.sub : undefined

    const b: HelloOk = {
      proto,
      mode: this.faults.booting ? 'booting' : proto === PROTO_FLOOR ? 'floor' : 'full',
      box: { id: 'sim-0001', build: this.update.current, tz: this.tz },
      clock: { source: 'ntp', syncedAtMs: this.#startedAtMs, uptimeMs: this.uptimeMs },
      caps: proto === PROTO_FLOOR
        ? ['status.core']
        : [...CAPS, ...(this.#cloud ? [CAP_CLOUD_TUN] : []), ...(this.#cars ? [CAP_DER_CAR] : [])],
      ...(this.#cloud ? { cloud: this.#cloud } : {}),
      capsHash: 'sim',
      // Sent so the app knows what to draw, and for nothing else. Hiding a
      // button is presentation; every refusal above is the box's.
      //
      // Both, as the box sends both. The role is what a sentence names; the
      // scopes are what a control is checked against, and they travel so the
      // app never expands a role through a table of its own. A simulator that
      // sent only the role let the app's own expansion stand in for the box's
      // and no test here could see the difference.
      role: this.#role,
      scopes: this.#scopes ?? [...(ROLE_SCOPES[this.#role] ?? [])],
      modes: MODE_CATALOG,
      ...(this.faults.booting
        ? { boot: { phase: 'vacuum' as const, pct: 40, etaMs: 90_000 } }
        : {}),
      ...(proto === PROTO_FLOOR ? { hint: 'app_update' as const } : {}),
      ...(inlineSub ? { subscribed: true as const } : {}),
    }

    // Bulk, not lane 0. The reply carries the capability list and the mode
    // catalogue, both of which vary in size with what the box supports — and
    // lane 0's whole purpose is that its frames do not vary in size with
    // anything. A handshake already announces itself by existing, so there is
    // nothing left for a variable length to leak.
    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'hello_ok', b } },
      bulkBucketFor(4000) ?? 4096
    )
    if (inlineSub) this.#onSub(inlineSub)
  }

  #onSub(sub: Sub): void {
    if (this.faults.booting) {
      this.#error('E_BOOTING', isRetryable('E_BOOTING'), { etaMs: 90_000 })
      return
    }

    const wasSubscribed = this.#subscribed
    this.#bucket = sub.bucket
    this.#hz = sub.hz
    this.#subscribed = true
    // A current box treats a repeated sub as a cadence change. A legacy box
    // sent a fresh snapshot for each one; keep that behaviour in its test mode.
    if (!wasSubscribed || !this.#inlineSubscribe) this.#sendSnapshot()
  }

  /**
   * Send the whole state, and reset what the delta stream is measured against.
   *
   * On subscribe, and again whenever `controlRev` moves. The real box does the
   * second one too: without it the app holds a revision the box has left
   * behind, and every command after the first is refused as a conflict with a
   * change the app itself made. That looked like an app bug on the dev screen
   * for exactly as long as nobody tapped a mode twice.
   */
  #sendSnapshot(): void {
    this.#lastSent.clear()
    this.#lastSourcesJson = JSON.stringify(this.#sources())

    const reading = this.#sample()
    this.#lastReading = reading

    const fields: Record<string, number> = {
      [FID.MODE]: MODE_KEYS.indexOf(this.#mode),
      [FID.GRID_W]: reading.gridW,
      [FID.PV_W]: reading.pvW,
      [FID.BATTERY_W]: reading.batteryW,
      [FID.BATTERY_SOC]: Math.round(reading.batterySocPermille),
      [FID.LOAD_W]: reading.loadW,
      [FID.EV_W]: reading.evW,
    }
    for (const [fid, v] of Object.entries(fields)) this.#lastSent.set(Number(fid), v)

    const snap: Snap = {
      uptimeMs: this.uptimeMs,
      controlRev: this.#controlRev,
      dict: DICT,
      fields,
      sources: this.#sources(),
      dispatchBlockedBy: this.#blockedSources(),
    }

    const payloadGuess = 2048
    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'snap', b: snap } },
      bulkBucketFor(payloadGuess) ?? 4096
    )
  }

  #onCmd(cmd: Cmd): void {
    // Idempotency first: a retry must return the original outcome, not act again.
    const prior = this.#idempotency.get(cmd.cmdId)
    if (prior) {
      this.#send(
        { lane: LANE_CONTROL, flags: 0, envelope: { t: 'cmd.ack', b: { cmdId: cmd.cmdId, ...prior } } },
        this.#bucket
      )
      return
    }

    // Before the expiry, the revision, the guards and the site's own state.
    // An op the box has never heard of is refused by name, exactly as the
    // box refuses it — falling through to some default behaviour would let
    // an app typo pass every test here and fail against every real box.
    if (!(cmd.op in OP_SCOPES) || (CAR_OPS.includes(cmd.op) && !this.#cars)) {
      this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { op: cmd.op } })
      return
    }

    // A grant that does not carry the scope is not a command that failed a
    // precondition — it is one that was never this caller's to make, and
    // nothing downstream should get the chance to act on it.
    const needed = OP_SCOPES[cmd.op]
    if (needed && !roleHasScope(this.#role, needed)) {
      this.#cmdResult(cmd.cmdId, 'rejected', {
        code: 'E_SCOPE_DENIED',
        args: { needScope: needed },
      })
      return
    }

    if (cmd.notValidAfterMs <= this.uptimeMs) {
      this.#cmdResult(cmd.cmdId, 'expired', { code: 'E_CMD_EXPIRED' })
      return
    }

    if (cmd.expect.rev !== this.#controlRev) {
      this.#cmdResult(cmd.cmdId, 'rejected', {
        code: 'E_CONFLICT',
        args: { expected: cmd.expect.rev, actual: this.#controlRev },
      })
      return
    }

    // Guards are re-evaluated here, against state as it is now — not as it
    // was when the user pressed the button.
    if (this.faults.failPreconditions || !this.#guardsHold(cmd)) {
      this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_PRECONDITION' })
      return
    }

    const lease = { leaseId: `lease-${cmd.cmdId.slice(0, 8)}`, expiresAtMs: this.uptimeMs + 900_000 }
    this.#idempotency.set(cmd.cmdId, lease)
    this.#controlRev += 1
    if (this.#subscribed) this.#sendSnapshot()

    this.#send(
      { lane: LANE_CONTROL, flags: 0, envelope: { t: 'cmd.ack', b: { cmdId: cmd.cmdId, ...lease } } },
      this.#bucket
    )

    // The intent is accepted; now it has to actually take effect. A mode
    // change alters what the planner does, so the plan is remade and pushed
    // unasked — otherwise the app would show yesterday's intent beside
    // today's mode and neither would look wrong.
    if (cmd.op === OP_SET_MODE) {
      const wanted = cmd.args['mode']
      if (typeof wanted === 'string' && MODE_KEYS.includes(wanted)) {
        this.#mode = wanted
        this.#planRev += 1
      }
    }

    // The echo of a requested value is never confirmation. Real confirmation
    // is the driver reading the value back, which may simply not happen.
    if (this.faults.neverConfirm) return

    // The household clock. Taken only while the box keeps none; a real box
    // then restarts, and the next hello names it.
    if (cmd.op === OP_SITE_TIME_ZONE_PROPOSE) {
      const tz = cmd.args['tz']
      if (typeof tz !== 'string' || tz === '' || tz === 'Local') {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNKNOWN_OP',
          args: { op: cmd.op, arg: 'tz', value: tz ?? null },
        })
      } else if (this.tz === 'UTC' || this.tz === 'Etc/UTC') {
        this.tz = tz
        this.#cmdResult(cmd.cmdId, 'applied')
      } else {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_PRECONDITION', args: { op: cmd.op, tz: this.tz } })
      }
      return
    }

    if (cmd.op === OP_SET_MODE) {
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: MODE_KEYS.indexOf(this.#mode),
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    // Household prefs. The mapped planner mode is decided here, the way
    // ApplyPlannerPrefs does, and only applied when a planner mode is
    // already driving. A manual house stays manual until "Use the plan".
    if (cmd.op === OP_PLANNER_PREFS_SET) {
      const k = cmd.args['safety_k']
      const exp = cmd.args['battery_export']
      if (k !== undefined && (typeof k !== 'number' || !Number.isFinite(k))) {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNKNOWN_OP',
          args: { op: cmd.op, arg: 'safety_k', value: k ?? null },
        })
        return
      }
      if (exp !== undefined && exp !== 'unknown' && exp !== 'not_allowed' && exp !== 'allowed') {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNKNOWN_OP',
          args: { op: cmd.op, arg: 'battery_export', value: exp ?? null },
        })
        return
      }
      if (k === undefined && exp === undefined) {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { op: cmd.op } })
        return
      }
      if (typeof k === 'number') this.#safetyK = clampSafetyK(k)
      if (exp !== undefined) this.#batteryExport = exp as BatteryExport
      const mapped = this.plannerPrefsBody()['mapped_mode']
      if (
        this.#mode.startsWith('planner_') &&
        typeof mapped === 'string' &&
        MODE_KEYS.includes(mapped) &&
        mapped !== this.#mode
      ) {
        this.#mode = mapped
      }
      this.#planRev += 1
      if (this.#subscribed) this.#sendSnapshot()
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: this.#safetyK,
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    // The car ops, on a box that keeps cars: the cable as the box reads it
    // now, then Core's answer. A tap or a goal for the car on the carport
    // changes what the charger plans for, so the plan is pushed again.
    if (this.#cars && CAR_OPS.includes(cmd.op)) {
      const now = this.#now()
      this.#cars.cable(evPluggedIn(now), now)
      const r = this.#cars.act(cmd.op, cmd.args, now)
      this.#cmdResult(
        cmd.cmdId,
        r.state,
        r.error,
        r.observed === undefined ? undefined : { value: r.observed, src: 'core', uptimeMs: this.uptimeMs }
      )
      if (r.state === 'applied') this.#sendPlan()
      return
    }

    // The charger's two ops, box conventions throughout: clearing is its
    // own signal because 0 W is a valid pause hold, an unknown loadpoint is
    // a bad argument, and the readback reports what the charger holds now.
    if (cmd.op === OP_LOADPOINT_HOLD) {
      if (cmd.args['id'] !== 'carport') {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { field: 'id' } })
        return
      }
      if (cmd.args['clear'] === true) {
        this.#evHold = null
      } else {
        const w = typeof cmd.args['power_w'] === 'number' ? cmd.args['power_w'] : 0
        if (w < 0) {
          this.#cmdResult(cmd.cmdId, 'rejected', {
            code: 'E_UNKNOWN_OP',
            args: { field: 'power_w' },
          })
          return
        }
        // A hold sets what the car draws; a running boost keeps letting the
        // house battery cover it, as the box does.
        this.#evHold = { powerW: Math.round(w) }
      }
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: this.#evHold?.powerW ?? 0,
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    if (cmd.op === OP_LOADPOINT_BOOST) {
      if (cmd.args['id'] !== 'carport') {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { field: 'id' } })
        return
      }
      if (cmd.args['cancel'] === true) {
        this.#stopBoost('cancelled')
      } else {
        // The box's rules, value for value: exactly one of duration_s and
        // expires_at_ms; a reserve of 5–100 % after its legacy-percent
        // reading; one minute to four hours; and a refusal, not a lease,
        // while an operator hold is on the charger or it runs on spare
        // solar only.
        const durS = typeof cmd.args['duration_s'] === 'number' ? cmd.args['duration_s'] : 0
        const expiresAt =
          typeof cmd.args['expires_at_ms'] === 'number' ? cmd.args['expires_at_ms'] : 0
        if (durS > 0 === expiresAt > 0) {
          this.#cmdResult(cmd.cmdId, 'rejected', {
            code: 'E_UNKNOWN_OP',
            args: { op: cmd.op, arg: 'duration_s', value: durS },
          })
          return
        }
        const now = this.#now()
        const expiresAtMs = durS > 0 ? now + durS * 1000 : expiresAt
        const raw =
          typeof cmd.args['min_battery_soc_pct'] === 'number' ? cmd.args['min_battery_soc_pct'] : 0
        const minBatterySoc = raw > 1 ? raw / 100 : raw
        const lengthS = (expiresAtMs - now) / 1000
        if (minBatterySoc < 0.05 || minBatterySoc > 1 || lengthS < 60 || lengthS > 4 * 3600) {
          this.#cmdResult(cmd.cmdId, 'rejected', {
            code: 'E_UNKNOWN_OP',
            args: { op: cmd.op, arg: 'lease', value: null },
          })
          return
        }
        if (this.#evSurplusOnly) {
          this.#cmdResult(cmd.cmdId, 'rejected', {
            code: 'E_UNAVAILABLE',
            args: { op: cmd.op },
          })
          return
        }
        this.#evBoost = { expiresAtMs, minBatterySoc }
        this.#evBoostStop = null
      }
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: this.#evBoost ? 1 : 0,
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    // The car's level, corrected: a fraction in [0, 1] as the box takes it,
    // refused by name when no car is on the cable — the route's 409 — and
    // read back as the level the box now holds.
    if (cmd.op === OP_LOADPOINT_SOC_SET) {
      if (cmd.args['id'] !== 'carport') {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { field: 'id' } })
        return
      }
      const soc = cmd.args['soc']
      if (typeof soc !== 'number' || soc < 0 || soc > 1) {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNKNOWN_OP',
          args: { op: cmd.op, arg: 'soc', value: soc ?? null },
        })
        return
      }
      if (!evPluggedIn(this.#now())) {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNAVAILABLE',
          args: { op: cmd.op, reason: 'unplugged' },
        })
        return
      }
      this.#evSoc = soc
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: this.#evSoc,
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    // PV only, on or off: stored, read back as 1 or 0 the way the box
    // reports a flag, and — as the box's own tick does — a running boost is
    // withdrawn the moment the charger goes back to spare solar only.
    if (cmd.op === OP_LOADPOINT_SURPLUS_ONLY_SET) {
      if (cmd.args['id'] !== 'carport') {
        this.#cmdResult(cmd.cmdId, 'rejected', { code: 'E_UNKNOWN_OP', args: { field: 'id' } })
        return
      }
      const on = cmd.args['surplus_only']
      if (typeof on !== 'boolean') {
        this.#cmdResult(cmd.cmdId, 'rejected', {
          code: 'E_UNKNOWN_OP',
          args: { op: cmd.op, arg: 'surplus_only', value: on ?? null },
        })
        return
      }
      this.#evSurplusOnly = on
      if (on) this.#stopBoost('surplus_only')
      this.#cmdResult(cmd.cmdId, 'applied', undefined, {
        value: this.#evSurplusOnly ? 1 : 0,
        src: 'core',
        uptimeMs: this.uptimeMs,
      })
      this.#sendPlan()
      return
    }

    const value = typeof cmd.args['watts'] === 'number' ? cmd.args['watts'] : 0
    this.#cmdResult(cmd.cmdId, 'applied', undefined, {
      value,
      src: SRC.BATTERY,
      uptimeMs: this.uptimeMs,
    })
  }

  /** The lease as the box would report it now: expiry is enforced lazily. */
  #liveBoost(): { expiresAtMs: number; minBatterySoc: number } | null {
    if (this.#evBoost && this.#evBoost.expiresAtMs <= this.#now()) this.#stopBoost('expired')
    return this.#evBoost
  }

  /** Withdraw the boost and keep the reason, as the box's controller does. Idempotent. */
  #stopBoost(reason: string): void {
    if (!this.#evBoost) return
    this.#evBoost = null
    this.#evBoostStop = { reason, atMs: this.#now() }
  }

  #onPlanGet(id: number): void {
    if (this.faults.booting) {
      this.#error('E_BOOTING', isRetryable('E_BOOTING'), {}, id)
      return
    }
    this.#sendPlan(id)
  }

  /** The plan as the box holds it now: what plan.get sends, and what the
   *  planner's own document describes. */
  planNow(): Plan {
    return buildPlan({
      house: this.house,
      mode: this.#mode,
      nowMs: this.#now(),
      uptimeMs: this.uptimeMs,
      socPermille: this.#socPermille,
      ceilingW: this.#ceilingW,
      rev: this.#planRev,
      stale: this.faults.planStale,
    })
  }

  #sendPlan(id?: number): void {
    const plan = this.planNow()

    this.#send(
      {
        lane: LANE_BULK,
        flags: 0,
        envelope: { t: 'plan', ...(typeof id === 'number' ? { id } : {}), b: plan },
      },
      bulkBucketFor(16000) ?? 16384
    )
  }

  /**
   * Answer a price window with the slots the market has actually published.
   *
   * The curve is the planner's, so the price on the chart and the price on
   * the timeline below it are the same number for the same hour. The total is
   * computed here because the box is where the tariff and the tax live.
   */
  #onPriceGet(id: number | undefined, q: PriceQuery): void {
    if (typeof id !== 'number') return

    if (this.faults.booting) {
      this.#error('E_BOOTING', isRetryable('E_BOOTING'), { etaMs: 90_000 }, id)
      return
    }

    const nowMs = this.#now()
    const dayStart = new Date(nowMs).setHours(0, 0, 0, 0)
    const publishedTo =
      dayStart + (new Date(nowMs).getHours() >= PRICE_PUBLISH_HOUR ? 2 : 1) * DAY_MS

    const slots: PriceSlot[] = []
    // Aligned to the local hour, not the UTC one. Every window this is asked
    // for starts at local midnight, and where the zone is offset by half an
    // hour — Kolkata, Chatham — a UTC-hour floor puts every slot thirty
    // minutes off the local day. The chart's midnight would then not be the
    // day boundary the rest of the view is drawn against, and a window that
    // reaches its end would report itself short.
    const first = new Date(q.fromMs).setMinutes(0, 0, 0)
    for (let at = first; at + HOUR_MS <= Math.min(q.toMs, publishedTo); at += HOUR_MS) {
      // Local hours, the same clock the day boundary and the publish hour
      // above are read in. Mixing the two shifted the sim's peaks off the
      // local hours the rest of the view is drawn in.
      const spot = priceAt(new Date(at).getHours())
      slots.push({
        startMs: at,
        durationMs: HOUR_MS,
        spotMinor: spot,
        totalMinor: importTotalMinor(spot),
      })
    }

    const last = slots[slots.length - 1]
    const prices: Prices = {
      zone: 'SE4',
      currency: 'SEK',
      slots,
      // An answer that reaches the end of the window is complete; anything
      // short of it says so, and an empty store is the shortest answer there is.
      //
      // The box also sets this for a window that begins after the start and for
      // a hole in the middle — three shapes, one flag, see docs/protocol.md.
      // The tail is the whole test here only because this loop can produce
      // neither of the others: it floors to the hour at or before `fromMs` and
      // walks one unbroken hour at a time. Read the contract, not this line,
      // for what `stale` means.
      stale: last === undefined || last.startMs + last.durationMs < q.toMs,
      // The rate importTotalMinor taxed the totals at, as the box sends it.
      vatPermille: Math.round(SIM_VAT_PCT * 10),
    }

    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'price', id, b: prices } },
      bulkBucketFor(16000) ?? 16384
    )
  }

  /**
   * Serve one call against the box's own HTTP API.
   *
   * The status line goes out first and separately, because that is what makes
   * the app's rule for telling the two kinds of failure apart hold with no
   * body inspection: once `api.head` has gone out, the handler answered and
   * the status is the answer; an `error` on this id means the passthrough
   * refused and nothing ran. The asymmetry in the deadline below has the same
   * cause — once a status has been reported the box is committed to it.
   */
  #onApiReq(id: number | undefined, req: ApiReq): void {
    if (typeof id !== 'number') return

    // No E_BOOTING here, deliberately. The box refuses a subscription and a
    // plan while it starts, because it genuinely has neither — but the API is
    // bound to the session a moment after the session exists, and until then
    // every request meets a handler that answers 503. The gate still runs
    // first: a starting box is not a box that has stopped asking who is
    // asking. See SimApi.serve.

    // One at a time. A second request while one is in flight is refused with
    // the code that already exists for "busy, come back" rather than a new
    // one minted for this path.
    if (this.#apiBusy) {
      this.#error('E_UNAVAILABLE', isRetryable('E_UNAVAILABLE'), { reason: 'busy' }, id)
      return
    }

    this.#apiBusy = true
    // Deferred, because on the box this is a handler running on its own
    // goroutine rather than something answered on the reader. Anything the
    // app does with two calls at once meets the same ordering here as there.
    setTimeout(() => {
      try {
        this.#serveApi(id, req)
      } finally {
        this.#apiBusy = false
      }
    }, 0)
  }

  #serveApi(id: number, req: ApiReq): void {
    const outcome = this.#api.serve({
      method: req.method,
      path: req.path,
      query: req.query ?? {},
      body: req.body ?? null,
      stepUp: req.stepUp === true,
      role: this.#role,
      booting: this.faults.booting,
    })

    if ('code' in outcome) {
      this.#error(outcome.code, isRetryable(outcome.code), outcome.args, id)
      return
    }

    // Refused by class, at the status line, before a byte streams. A PWA
    // inside a Noise session has nothing useful to do with an archive, and
    // carrying one would promise more than this delivers.
    if (!carriesOverSession(outcome.contentType)) {
      this.#error('E_UNSUPPORTED_MEDIA', isRetryable('E_UNSUPPORTED_MEDIA'), {
        contentType: outcome.contentType,
      }, id)
      return
    }

    const ceiling = Math.min(req.maxBytes ?? API_MAX_BYTES, API_MAX_BYTES)
    const truncated = outcome.body.length > ceiling
    const body = truncated ? outcome.body.slice(0, ceiling) : outcome.body

    const head: ApiHead = {
      status: outcome.status,
      // Canonical, because that is how the box spells them. Its allowlist is
      // three names — Content-Type, ETag, Last-Modified — copied out of Go's
      // header map, so a caller reading this by a lower-case key finds its
      // answer here and nothing at all against a real box. Only Content-Type
      // has a value to carry from this simulator.
      headers: { 'Content-Type': outcome.contentType },
      // Null unless the handler declared a length, which in process it almost
      // never does — the box sends what the handler set and nothing guessed,
      // because a guessed figure is a progress bar that lies.
      len: null,
    }
    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'api.head', id, b: head } },
      bulkBucketFor(512) ?? 1024
    )

    let seq = 0
    for (let at = 0; at < body.length; at += API_CHUNK_BYTES) {
      // slice, never subarray. A subarray keeps the whole body's buffer
      // behind it, and the CBOR encoder writes the buffer — so every chunk
      // would carry the entire answer and the first one would overrun its
      // bucket. Found by the chunking test, which is why that test asks for a
      // window big enough to need more than one.
      const chunk: ApiChunk = { seq: seq++, data: body.slice(at, at + API_CHUNK_BYTES) }
      this.#send(
        { lane: LANE_BULK, flags: 0, envelope: { t: 'api.chunk', id, b: chunk } },
        bulkBucketFor(chunk.data.length + 256) ?? 16384
      )
    }

    const end: ApiEnd = { bytes: body.length, truncated }
    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'api.end', id, b: end } },
      bulkBucketFor(256) ?? 1024
    )
  }

  /** The mode the site is running in. Read by the planner. */
  get mode(): SiteMode {
    return this.#mode
  }

  /**
   * Answer a history window with tiles.
   *
   * Downsampling happens here and only here — the client never receives more
   * points than it asked room for. A window too wide for the requested
   * resolution is served coarser and says so in `resActual`; it is never
   * refused, because "too much data" is the box's problem to solve, not a
   * sentence a person can act on.
   */
  #onHistQuery(id: number | undefined, q: HistQuery): void {
    // Without a request id there is nothing to answer to. Replying on a bare
    // channel would look like an unsolicited chunk to every other listener.
    if (typeof id !== 'number') return

    if (this.faults.booting) {
      this.#error('E_BOOTING', isRetryable('E_BOOTING'), { etaMs: 90_000 }, id)
      return
    }

    const names = (q.series ?? []).filter((n) => n in HIST_SERIES)
    if (names.length === 0) {
      this.#error('E_UNAVAILABLE', isRetryable('E_UNAVAILABLE'), { detail: 'no series this box records' }, id)
      return
    }

    const res = q.res === '1h' ? '1h' : '5m'
    const plan = planQuery(res, q.fromMs, q.toMs, q.maxPoints ?? DEFAULT_MAX_POINTS)
    const have = new Map((q.have ?? []).map((h) => [h.tileId, h.etag]))
    const nowMs = this.#now()
    const tileSpanMs = RESOLUTIONS[plan.res].tileSpanMs

    for (const tile of plan.tiles) {
      const partial = tile.startMs + tileSpanMs > nowMs
      const data = packColumns(
        this.#histColumns(plan.res, tile.startMs, tile.points, plan.stride, names)
      )
      const etag = etagOf(data)

      // The etag earns its keep here: a closed tile the client already holds
      // never crosses the wire a second time. The trailing tile is still
      // filling, so it is always sent and never cached.
      if (!partial && have.get(tile.tileId) === etag) continue

      const chunk: HistChunk = {
        tileId: tile.tileId,
        etag,
        res: plan.res,
        startMs: tile.startMs,
        stepMs: plan.stepMs,
        series: names,
        data,
        partial,
      }

      this.#send(
        { lane: LANE_BULK, flags: 0, envelope: { t: 'hist.chunk', id, b: chunk } },
        bulkBucketFor(data.length + 256) ?? 16384
      )
    }

    const end: HistEnd = {
      resActual: plan.res,
      gaps: this.#histGaps(plan.res, q.fromMs, q.toMs),
    }
    this.#send(
      { lane: LANE_BULK, flags: 0, envelope: { t: 'hist.end', id, b: end } },
      bulkBucketFor(512) ?? 1024
    )
  }

  /**
   * Generate one tile's columns from the same sample() the live view uses.
   *
   * Same generator, same seed, same minute — so a value the Now screen showed
   * an hour ago is the value the chart draws for that hour. A separate
   * history generator would drift, and the first person to notice would be a
   * user comparing two screens of the same house.
   */
  #histColumns(
    res: '5m' | '1h',
    startMs: number,
    points: number,
    stride: number,
    names: string[]
  ): Int32Array[] {
    const baseStepMs = RESOLUTIONS[res].stepMs
    const endMs = startMs + points * stride * baseStepMs
    const nowMs = this.#now()
    const oldestMs = nowMs - RESOLUTIONS[res].retentionMs
    const outage = this.faults.histOutage

    // INT32_MIN, not zero. Zero is a real reading — a house that drew nothing
    // — and a chart cannot tell the two apart after the fact.
    const columns = names.map(() => new Int32Array(points).fill(MISSING_SAMPLE))
    const sums = new Float64Array(names.length)
    const readers = names.map((n) => HIST_SERIES[n]!)

    let socPermille = HIST_DAY_ANCHOR_PERMILLE
    let day = Math.floor(startMs / DAY_MS)
    let inBucket = 0
    let present = 0
    let bucketIndex = 0

    // Starts at midnight so state of charge arrives at the tile boundary the
    // same way whichever tile of the day is asked for.
    for (let t = day * DAY_MS; t < endMs; t += baseStepMs) {
      const d = Math.floor(t / DAY_MS)
      if (d !== day) {
        day = d
        socPermille = HIST_DAY_ANCHOR_PERMILLE
      }

      const reading = sample(this.house, t, socPermille, this.#ceilingW)
      socPermille = stepSoc(this.house, socPermille, reading.batteryW, baseStepMs)

      if (t < startMs) continue

      const missing =
        t >= nowMs ||
        t < oldestMs ||
        (outage !== null && t >= outage.fromMs && t < outage.toMs)

      if (!missing) {
        for (let s = 0; s < readers.length; s++) sums[s]! += readers[s]!(reading)
        present += 1
      }

      if (++inBucket === stride) {
        // A bucket with nothing in it stays missing. Averaging over the
        // samples that did arrive would quietly paper over an outage.
        if (present > 0) {
          for (let s = 0; s < readers.length; s++) {
            columns[s]![bucketIndex] = Math.round(sums[s]! / present)
          }
        }
        sums.fill(0)
        present = 0
        inBucket = 0
        bucketIndex += 1
      }
    }

    return columns
  }

  /** Ranges the box has nothing for, and why — so the UI can say rather than guess. */
  #histGaps(res: '5m' | '1h', fromMs: number, toMs: number): HistEnd['gaps'] {
    const nowMs = this.#now()
    const oldestMs = nowMs - RESOLUTIONS[res].retentionMs
    const outage = this.faults.histOutage

    const gaps: HistEnd['gaps'] = []
    const add = (a: number, b: number, reason: HistEnd['gaps'][number]['reason']) => {
      const start = Math.max(a, fromMs)
      const end = Math.min(b, toMs)
      if (end > start) gaps.push({ fromMs: start, toMs: end, reason })
    }

    add(fromMs, oldestMs, 'evicted')
    if (outage) add(outage.fromMs, outage.toMs, 'box_down')
    add(nowMs, toMs, 'no_data')

    return gaps
  }

  #guardsHold(cmd: Cmd): boolean {
    if (!this.#lastReading) return true

    const current: Record<number, number> = {
      [FID.GRID_W]: this.#lastReading.gridW,
      [FID.PV_W]: this.#lastReading.pvW,
      [FID.BATTERY_W]: this.#lastReading.batteryW,
      [FID.BATTERY_SOC]: Math.round(this.#socPermille),
      [FID.LOAD_W]: this.#lastReading.loadW,
      [FID.EV_W]: this.#lastReading.evW,
    }

    return cmd.expect.guards.every((g) => {
      const v = current[g.fid]
      if (v === undefined) return false
      switch (g.op) {
        case 'lt':
          return v < g.value
        case 'lte':
          return v <= g.value
        case 'gt':
          return v > g.value
        case 'gte':
          return v >= g.value
      }
    })
  }

  #sources(): Record<string, SourceWire> {
    const mk = (id: string, kind: string, name: string, staleAfterMs: number): SourceWire => {
      const forced = this.faults.sourceStates[id]
      const state: SourceState = forced ?? 'live'
      // A source forced stale has not answered recently — say so honestly
      // rather than reporting a fresh timestamp with a stale label.
      const lastOkMs =
        state === 'live' ? this.uptimeMs : Math.max(0, this.uptimeMs - staleAfterMs * 3)
      return { kind, name, lastOkMs, staleAfterMs, state }
    }

    return {
      [SRC.METER]: mk(SRC.METER, 'meter', 'P1 meter', 5_000),
      [SRC.PV]: mk(SRC.PV, 'inverter', 'Sungrow inverter', 15_000),
      [SRC.BATTERY]: mk(SRC.BATTERY, 'battery', 'Sungrow battery', 15_000),
    }
  }

  /** The box's own safety rule: stale meter data stops dispatch. */
  #blockedSources(): string[] {
    const meter = this.faults.sourceStates[SRC.METER]
    return meter && meter !== 'live' ? [SRC.METER] : []
  }

  #cmdResult(
    cmdId: string,
    state: 'applied' | 'rejected' | 'expired' | 'superseded' | 'unconfirmed',
    error?: { code: string; args?: Record<string, unknown> },
    observed?: { value: number; src: string; uptimeMs: number }
  ): void {
    this.#send(
      {
        lane: LANE_CONTROL,
        flags: 0,
        envelope: {
          t: 'cmd.result',
          b: { cmdId, state, ...(error ? { error } : {}), ...(observed ? { observed } : {}) },
        },
      },
      this.#bucket
    )
  }

  #error(code: string, retryable: boolean, args?: Record<string, unknown>, id?: number): void {
    this.#send(
      {
        lane: LANE_CONTROL,
        flags: 0,
        envelope: {
          t: 'error',
          ...(typeof id === 'number' ? { id } : {}),
          b: { code, retryable, ...(args ? { args } : {}) },
        },
      },
      this.#bucket
    )
  }

  #send(frame: Frame, bucket: number): void {
    if (this.faults.frameLossRate > 0 && Math.random() < this.faults.frameLossRate) return

    const bytes = encodeFrame(frame, bucket)
    for (const h of this.#out) h(bytes)
  }
}

/* The box's own HTTP API, as the simulator serves it.
 *
 * A peer, not a mock. It carries the box's own prices for the routes it knows,
 * refuses in the box's order, and answers with the same JSON the box's
 * handlers produce — so a test passing against this means the app can talk to
 * a box, not that a stub agreed with itself.
 *
 * THE ROUTE TABLE BELOW BELONGS TO THE BOX AND MUST NEVER BE COPIED INTO THE
 * APP. The app carries no list of tiers: it asks, is refused, and acts on the
 * refusal. That is what makes a route which gains an actuating side effect
 * next year fail loudly here instead of quietly dispatching a stale order.
 *
 * It is a mirror of `api.routes` in srcfl/ftw, not the whole of it — the box
 * prices 132 routes and this serves the handful the app calls, plus the ones
 * that make each tier's refusal provable. A route missing from this table is
 * refused exactly as an unpriced route is on the box, so adding a call to the
 * app means adding its line here: the same one-line cost the box pays, in the
 * same wrong-safe direction.
 *
 * The tier used to be read off the METHOD here, because that is what the app's
 * own protocol note said the box did. It is not. The box decides per route,
 * beside the handler, and it settled that after the method rule was wrong
 * twice in one review: GET /api/caldav/credentials hands out a password that
 * is a write channel into dispatch, and POST /api/self_tune/start drives every
 * battery in the house through ±3000 W for minutes. A verb knows neither. A
 * simulator that shared the app's misreading is worse than no simulator: every
 * test here passed while a real box refused what the app had drawn.
 */

import { DAY_ANCHOR_PERMILLE, sample, stepSoc, type HouseConfig, type Reading } from './energy'
import { simulatedJournal } from './journal'
import { OP_PLANNER_PREFS_SET, OP_SET_MODE, ROLE_OWNER, ROLE_VIEWER, type Plan, type Role } from '$lib/protocol/messages'
import { CLOUD_SCOPES, roleHasScope } from '$lib/protocol/contract'
import { wireBytes } from '$lib/protocol/frame'
import { buildEnrollmentUrl } from '$lib/identity/enrollment'
import { encodeBase64url } from '$lib/identity/base64url'
import type { SimRestart, SimUpdate } from './update'
import type { SimCars } from './cars'
/** The box's FTW Cloud terms and the statistics policy they include. */
const SIM_CLOUD_POLICY = 'ftw-cloud-2026-10-v3'
const SIM_STATS_POLICY = 'ftw-project-stats-2026-10-v3'
/** Days of history the simulated box holds to send to research. */
const SIM_RESEARCH_DAYS = 14
/** The id the simulated box sends under while sharing: 32 hex, as Core's. */
const SIM_RESEARCH_ID = '5e1f0c3a9b7d4e2f8a6c1b0d3e5f7a90'

/**
 * The rule types the box's notifications engine knows — the catalogue kinds
 * plus the engine's own older events. The box's list, not the app's: an app
 * that names a type outside this meets a 400 naming it, which is the trap
 * that keeps a newer app from silently seeding rules an old box never had.
 */
const RULE_TYPES = [
  'driver_offline',
  'driver_recovered',
  'update_available',
  'fuse_over_limit',
  'concurrent_drivers_offline',
  'charging.connected',
  'charging.session_complete',
  'charging.interrupted',
  'charging.goal_at_risk',
  'update.available',
  'update.installed',
  'driver.offline',
  'fuse.over_limit',
  'cloud.granted',
  'cloud.revoked',
]

/** The box seeds these on: each says the house started or stopped sending a
 * readable copy to FTW Cloud, which every owner should hear unasked, or that
 * a newer FTW is ready, once per version (srcfl/ftw#2033). */
const ON_BY_DEFAULT = new Set(['cloud.granted', 'cloud.revoked', 'update.available'])

/**
 * How much a route costs before it runs. Four, not three.
 *
 * read      answers a question, changes nothing, and hands back nothing that
 *           could be replayed as authority. A shared viewer may ask for it.
 * configure changes a setting. Owner, and usually a step-up. A late execution
 *           is the same instruction, only later. A route marked noStepUp skips
 *           the ceremony.
 * actuate   moves energy, or takes control of what is moving it. Refused
 *           through the passthrough for everybody: an HTTP request carries no
 *           expiry, and a request with no expiry must not move energy.
 * local     served only on the box's own page, at home. Its answer holds a
 *           credential or a whole file, or doing it needs somebody standing at
 *           the box. Not a permission an owner is missing, which is why it is
 *           a tier and not a role check.
 */
export type ApiTier = 'read' | 'configure' | 'actuate' | 'local'

/** What the box knows about a route before it runs it. */
export interface RouteFacts {
  tier: ApiTier
  /**
   * The command that does this instead, when one exists. Absent means the box
   * has no command for it yet, and the honest reading of an absent op is that
   * the control is not available over the session at all.
   */
  cmdOp?: string
  /**
   * The body replaces a whole document rather than editing part of one, so a
   * sender working from an older idea of it drops every field it never knew.
   */
  replacesAll?: boolean
  /**
   * Owner is enough; no fresh passkey ceremony. The charging schedule is
   * the case: login already proved who is asking.
   */
  noStepUp?: boolean
}

/**
 * The box's prices, route by route, in the box's own words.
 *
 * `{id}` is a path parameter, matched a segment at a time exactly as the box's
 * router matches it.
 */
const ROUTES: Record<string, RouteFacts> = {
  // Reads the app makes, and one it never will.
  'GET /api/status': { tier: 'read' },
  'GET /api/control/journal': { tier: 'read' },
  'GET /api/planner/prefs': { tier: 'read' },
  'POST /api/planner/prefs': { tier: 'actuate', cmdOp: OP_PLANNER_PREFS_SET },
  'GET /api/energy/daily': { tier: 'read' },
  'GET /api/savings/daily': { tier: 'read' },
  'GET /api/energy/history': { tier: 'read' },
  'GET /api/app-link/devices': { tier: 'read' },
  // A read that answers with a gzipped archive. Priced read because it hands
  // back nothing replayable — the session refuses it later, at the status
  // line, by what it is rather than by which path asked.
  'GET /api/research/load/dump': { tier: 'read' },

  // Settings. A late execution is the same instruction, only later.
  'POST /api/app-link/pairing': { tier: 'configure' },
  'DELETE /api/app-link/devices/{id}': { tier: 'configure' },
  'PATCH /api/app-link/devices/{id}': { tier: 'configure' },
  // Both are GETs, and neither is a read: one sweeps the home network, the
  // other goes out to the update server. The check needs no ceremony since
  // srcfl/ftw#2027: a phone asks it to say whether a newer Core exists.
  'GET /api/scan': { tier: 'configure' },
  'GET /api/version/check': { tier: 'configure', noStepUp: true },
  // Installing that Core keeps its ceremony. Its progress is a read, as the
  // box's own page polls it.
  'POST /api/version/update': { tier: 'configure' },
  'GET /api/version/update/status': { tier: 'read' },
  'GET /api/components': { tier: 'read' },
  'POST /api/config': { tier: 'configure', replacesAll: true },

  // Energy, or control of what moves it.
  'POST /api/mode': { tier: 'actuate', cmdOp: OP_SET_MODE },
  'POST /api/self_tune/start': { tier: 'actuate' },
  'POST /api/battery/manual_hold': { tier: 'actuate' },
  'DELETE /api/battery/manual_hold': { tier: 'actuate' },

  // The charger. Reads are reads; everything that starts, stops or redirects
  // charging is actuation, priced exactly as the box prices it. The schedule
  // alone is configuration — a standing instruction about future days, with
  // its own route since srcfl/ftw#869 — and NoStepUp, because login already
  // proved who is asking. The target route it once rode stays actuation,
  // because target also carries one-shot fields that move energy now.
  'GET /api/loadpoints': { tier: 'read' },
  'GET /api/cars': { tier: 'read' },
  'POST /api/loadpoints/{id}/vehicle': { tier: 'configure' },
  'PUT /api/loadpoints/{id}/schedule': { tier: 'configure', noStepUp: true },
  'DELETE /api/loadpoints/{id}/schedule': { tier: 'configure', noStepUp: true },
  'GET /api/mpc/plan': { tier: 'read' },
  'GET /api/loadpoints/{id}/manual_hold': { tier: 'read' },
  'GET /api/loadpoints/{id}/battery_boost': { tier: 'read' },
  'POST /api/loadpoints/{id}/target': { tier: 'actuate' },
  'POST /api/loadpoints/{id}/soc': { tier: 'actuate' },
  'POST /api/loadpoints/{id}/force_start': { tier: 'actuate' },
  'POST /api/loadpoints/{id}/manual_hold': { tier: 'actuate' },
  'DELETE /api/loadpoints/{id}/manual_hold': { tier: 'actuate' },
  'POST /api/loadpoints/{id}/battery_boost': { tier: 'actuate' },
  'DELETE /api/loadpoints/{id}/battery_boost': { tier: 'actuate' },

  // Push. The vapid key is public by design, and what the box has sent is a
  // record like any history; everything that changes what a phone hears —
  // where to send, which kinds, a test through the pipe — is configuration.
  'GET /api/notifications/vapid': { tier: 'read' },
  'GET /api/notifications/history': { tier: 'read' },
  'GET /api/notifications/rules': { tier: 'read' },
  'POST /api/notifications/subscriptions': { tier: 'configure' },
  'DELETE /api/notifications/subscriptions/{id}': { tier: 'configure' },
  'PUT /api/notifications/rules': { tier: 'configure' },
  'POST /api/notifications/test': { tier: 'configure' },

  // Owner recovery: a late restart is the same instruction, only later.
  'POST /api/restart': { tier: 'configure' },

  // FTW Cloud. The handlers admit only the home's owner over a session; the
  // grant needs no ceremony, as the box cannot check the app's.
  'GET /api/cloud': { tier: 'read' },
  'GET /api/cloud/stats-policy': { tier: 'read' },
  'POST /api/cloud/grant': { tier: 'configure', noStepUp: true },

  // Sharing with research. Yes or no is the owner's, and the owner is enough.
  'GET /api/research/share': { tier: 'read' },
  'POST /api/research/share': { tier: 'configure', noStepUp: true },

  // At the box, in the house. A credential, a whole file, or a person needed
  // in the room.
  'GET /api/config': { tier: 'local' },
  'GET /api/caldav/credentials': { tier: 'local' },
  'GET /api/logs': { tier: 'local' },
  'GET /api/support/dump': { tier: 'local' },
  'GET /api/backups/{id}': { tier: 'local' },
  'GET /api/oauth/myuplink/start': { tier: 'local' },
}

/** A route the box's router claims: which pattern matched, and its price. */
export interface Matched {
  pattern: string
  facts: RouteFacts
  /** Path parameters, by the name the pattern gave them. */
  params: Record<string, string>
}

/**
 * What the box's router says about a request, or null when nothing claims it.
 *
 * Null is the box's static catch-all. Its router matches method and path
 * together, so a path no route claims AND a method a route was never
 * registered for both land on the file server that serves the box's own web
 * page — and the session does not carry that page, because the box being a
 * second origin under another name is the thing the architecture rejected.
 *
 * The gate and the handler read the same answer, deliberately. A route marked
 * actuate that a second hand-rolled matcher failed to recognise would be an
 * actuation the passthrough let through.
 */
export function matchRoute(method: string, path: string): Matched | null {
  const asked = path.split('/')

  for (const [route, facts] of Object.entries(ROUTES)) {
    const [routeMethod, routePath] = route.split(' ') as [string, string]
    if (routeMethod !== method) continue

    const pattern = routePath.split('/')
    if (pattern.length !== asked.length) continue

    const params: Record<string, string> = {}
    const hit = pattern.every((seg, i) => {
      const got = asked[i] ?? ''
      if (seg.startsWith('{') && seg.endsWith('}')) {
        if (got === '') return false
        params[seg.slice(1, -1)] = got
        return true
      }
      return seg === got
    })
    if (hit) return { pattern: route, facts, params }
  }
  return null
}

/** A refusal: no handler ran, and the app hears an `error` on the request id. */
export interface ApiRefusal {
  code: string
  args?: Record<string, unknown>
}

/** An answer: a handler ran, and the status is what it said. */
export interface ApiAnswer {
  status: number
  contentType: string
  body: Uint8Array
}

export interface SimDevice {
  id: string
  role: Role
  addedAtMs: number
  lastSeenMs: number
}

export interface SimApiOptions {
  house: HouseConfig
  now: () => number
  ceilingW: number
  /** Fields the console lays over the battery's control row; see SimFaults. */
  batteryControl?: () => Record<string, unknown> | null
  /** The share of each day the box knew the home's use; see SimFaults. */
  homeKnownShare?: () => number
  /** False only in the public demo, whose changes never leave memory. */
  requireStepUp?: boolean
  /** This session's own device id, so its row can be marked. */
  deviceId?: string
  /**
   * What the door has done to the charger, read live from the box. The
   * loadpoints answer must describe the same household the stream does.
   */
  loadpointState?: () => {
    holdW: number | null
    boost: { expiresAtMs: number; minBatterySoc: number } | null
    /** The last stop's reason, kept until the next boost, as the box keeps it. */
    boostStop: { reason: string; atMs: number } | null
    /** The car's level as the box holds it, a 0–1 fraction. */
    soc: number
    surplusOnly: boolean
  }
  /**
   * The live sample the 1 Hz stream is already sending. Status must describe
   * the same moment or the hero and the charger sheet disagree.
   */
  liveReading?: () => Reading | null
  /** GET /api/planner/prefs, as the box currently holds it. */
  plannerPrefs?: () => Record<string, unknown>
  /** The plan the box holds, which its planner's document describes. */
  plan?: () => Plan
  /**
   * The cars the box keeps, on a box that lists der.car; null on one from
   * before cars. Read with the cable as the loadpoints answer says it.
   */
  cars?: () => SimCars | null
  /** The box's updater, and how it restarts onto a new version. */
  update?: SimUpdate
  restart?: SimRestart
}

const DAY_MS = 86_400_000

/**
 * Whether the simulated car is on the cable: from the evening commute until
 * the morning departure, UTC. One rule for the loadpoints answer and for the
 * door, so a level set for a car that is not there is refused the way the
 * box refuses it.
 */
export function evPluggedIn(nowMs: number): boolean {
  const d = new Date(nowMs)
  const hourOfDay = d.getUTCHours() + d.getUTCMinutes() / 60
  return hourOfDay >= 17 || hourOfDay < 7
}

/** The box's own word for a code somebody reads aloud, and its own TTL. */
const appPairingKindSpoken = 'spoken'
const PAIRING_TTL_MS = 10 * 60_000

/** How finely a replayed day is integrated. 96 samples is a quarter-hour. */
const DAILY_STEP_MS = 15 * 60_000

/**
 * The box's vapid public key: an uncompressed P-256 point, base64url. Fixed
 * nonsense bytes rather than a real key — nothing in this tree verifies a
 * push signature, and a value that changed per run would make every test's
 * subscription an accident of ordering.
 */
const SIM_VAPID_PUBLIC = encodeBase64url(
  new Uint8Array([4, ...Array.from({ length: 64 }, (_, i) => i + 1)])
)

const text = new TextEncoder()

function forbidden(): ApiAnswer {
  return json(403, { error: 'this phone is not allowed to see that' })
}

function answer(a: { status: number; body: unknown }): ApiAnswer {
  return json(a.status, a.body)
}

function json(status: number, value: unknown): ApiAnswer {
  return {
    status,
    contentType: 'application/json',
    body: wireBytes(text.encode(JSON.stringify(value))),
  }
}

export class SimApi {
  #opts: SimApiOptions
  #devices: SimDevice[]
  #vehicleCapacityWh = 60000
  #pairing: { code: string; role: Role; expiresAtMs: number } | null = null
  /**
   * The charger's standing instruction, mutable the way the box's is.
   * Null after a DELETE — the box serves no schedule field then, and the
   * app must meet that as an absence rather than an empty object.
   */
  #schedule: Record<string, unknown> | null = {
    soc: 0.84,
    time_of_day_min: 420,
    recurring: true,
  }

  /**
   * Where this box sends pushes, keyed by endpoint the way the box keys
   * them: posting the same endpoint twice is the same phone re-registering
   * and answers the same id, never a second row.
   */
  #pushSubscriptions = new Map<string, { id: string }>()
  #nextPushId = 1
  /**
   * The rules document, exactly as the box stores it: null until first
   * touched, then the full seeded set. The box's defaults are DISABLED —
   * sparse by design — and each PUT entry replaces its type's whole rule.
   */
  #pushRules: { enabled: boolean; events: Record<string, unknown>[] } | null = null
  /** How many test pushes were asked for, for a test to look at. */
  #testPushes = 0
  /** How many times this box was asked to restart, for a test to look at. */
  #restarts = 0
  /**
   * The FTW Cloud grant as the box holds it: off until an owner grants it,
   * then the terms it was granted under.
   */
  #cloud: { on: boolean; policy: string } = { on: false, policy: '' }
  /** Grants asked for, for a test to look at. */
  #cloudGrants = 0
  /**
   * Sharing with research as the box keeps it: off and never asked until the
   * owner answers. `allowed` is false while a partner controls the site.
   * `stopDeletes` is the old promise: stopping deletes what was sent.
   */
  #research = { sharing: false, asked: false, allowed: true, sentDays: 0, deletesPending: 0, stopDeletes: false }
  /** The bodies posted to /api/research/share, for a test to look at. */
  #researchAnswers: unknown[] = []
  #plannerPrefs?: () => Record<string, unknown>

  /**
   * Whether a configure call needs the ceremony. False only in the public
   * demo, and settable so a person reviewing the update in a browser without
   * a passkey can reach the button's far side.
   */
  get requireStepUp(): boolean {
    return this.#opts.requireStepUp !== false
  }

  set requireStepUp(on: boolean) {
    this.#opts = { ...this.#opts, requireStepUp: on }
  }

  constructor(opts: SimApiOptions) {
    this.#opts = opts
    if (opts.plannerPrefs) this.#plannerPrefs = opts.plannerPrefs
    const now = opts.now()
    this.#devices = [
      {
        id: opts.deviceId ?? 'a1b2c3d4',
        role: ROLE_OWNER,
        addedAtMs: now - 40 * DAY_MS,
        lastSeenMs: now,
      },
      {
        id: 'f7e6d5c4',
        role: ROLE_VIEWER,
        addedAtMs: now - 6 * DAY_MS,
        lastSeenMs: now - 3 * 3_600_000,
      },
    ]
  }

  get devices(): readonly SimDevice[] {
    return this.#devices
  }

  /** The push rows this box would send to, for a test to look at. */
  get pushSubscriptions(): readonly string[] {
    return [...this.#pushSubscriptions.keys()]
  }

  /** kind -> on as this box stores it, with unset kinds at their default. */
  get pushRules(): Record<string, boolean> {
    const doc = this.#pushRules ?? this.#seededRules()
    return Object.fromEntries(
      doc.events.map((e) => [String(e['type']), e['enabled'] === true])
    )
  }

  /**
   * The default rule set exactly as the box seeds it: every kind disabled
   * but the two FTW Cloud notices and a newer FTW.
   * The thresholds exist so a partial PUT entry would visibly wipe them —
   * the trap the app's whole-entry rule guards against.
   */
  #seededRules(): { enabled: boolean; events: Record<string, unknown>[] } {
    return {
      enabled: false,
      events: RULE_TYPES.map((type) => ({
        type,
        enabled: ON_BY_DEFAULT.has(type),
        threshold_s: 300,
        threshold_n: 0,
        priority: 3,
        tags: '',
        title_template: '',
        body_template: '',
        cooldown_s: 3600,
      })),
    }
  }

  /** The master switch as this box holds it, for a test to look at. */
  get pushEnabled(): boolean {
    return (this.#pushRules ?? this.#seededRules()).enabled
  }

  get testPushes(): number {
    return this.#testPushes
  }

  /** Restarts this box was asked for, for a test to look at. */
  get restarts(): number {
    return this.#restarts
  }

  /** The FTW Cloud grant, and how many grants were asked for. */
  get cloud(): { on: boolean; policy: string; grants: number } {
    return { ...this.#cloud, grants: this.#cloudGrants }
  }

  /** The owner accepted the terms on the box's own page. */
  acceptCloudOnBox(): void {
    this.#cloud = { on: true, policy: SIM_CLOUD_POLICY }
  }

  /** Sharing with research, and every body posted to it. */
  get research(): { sharing: boolean; asked: boolean; allowed: boolean; answers: readonly unknown[] } {
    const { sharing, asked, allowed } = this.#research
    return { sharing, asked, allowed, answers: [...this.#researchAnswers] }
  }

  /** A partner takes control of the site, or gives it back. */
  set researchAllowed(on: boolean) {
    this.#research.allowed = on
  }

  /** The box began sharing under the old promise: stopping deletes. */
  set researchStopDeletes(on: boolean) {
    this.#research.stopDeletes = on
  }

  /**
   * Serve one request, or refuse it.
   *
   * The order is the box's: what the path is, then whether any route claims
   * it, then what that route costs, then who is asking, then whether the
   * ceremony happened. A handler runs only once all of it has passed, which is
   * what makes "an `error` on this id means no handler ran" true rather than
   * merely intended.
   *
   * Every tier has a branch, including read, and the default is closed. That
   * shape is the fix for how a credential once got out of the box: a gate
   * written as a chain of cases with no read branch let a route the router
   * happened to call a read meet no check at all.
   */
  serve(req: {
    method: string
    path: string
    query: Record<string, string>
    body: Uint8Array | null
    stepUp: boolean
    role: Role
    /**
     * The box is still starting. The API is bound to the session a moment
     * after the session exists, so every route answers 503 until it is.
     */
    booting?: boolean
  }): ApiRefusal | ApiAnswer {
    if (badPath(req.path)) return { code: 'E_UNKNOWN_OP', args: { t: 'api.req', field: 'path' } }

    const matched = matchRoute(req.method, req.path)
    // The box's own file server, which this session does not carry.
    if (!matched) return { code: 'E_UNKNOWN_OP', args: { t: 'api.req', field: 'path' } }

    const { tier, cmdOp, replacesAll } = matched.facts
    // An older Core priced the version check with the ceremony.
    const noStepUp =
      matched.facts.noStepUp === true &&
      !(matched.pattern === 'GET /api/version/check' && this.#opts.update?.checkNeedsStepUp === true)

    switch (tier) {
      case 'read':
        // Nothing to check, and that is a claim about the tier rather than an
        // absence. Anything handing back a credential is local and never
        // arrives here.
        break

      case 'configure':
        if (replacesAll) return { code: 'E_WHOLE_DOCUMENT', args: { path: req.path } }
        // The role gate comes before the ceremony gate on purpose: telling a
        // viewer to hold up their face and then refusing them anyway would be
        // asking someone to prove something that changes nothing.
        if (req.role !== ROLE_OWNER) {
          return { code: 'E_SCOPE_DENIED', args: { needRole: ROLE_OWNER, role: req.role } }
        }
        if (this.#opts.requireStepUp !== false && !req.stepUp && !noStepUp) {
          return { code: 'E_NEEDS_STEP_UP', args: { tier } }
        }
        break

      case 'actuate':
        // No role check and no ceremony check above it: the tier is refused
        // for everybody, so a stronger caller would only reach the same answer
        // by a longer route. The op is named only when a command exists.
        return {
          code: 'E_USE_CMD',
          args: { path: req.path, ...(cmdOp ? { op: cmdOp } : {}) },
        }

      default:
        // Local, and anything this gate has no branch for. Neither the role
        // nor the ceremony is consulted: asking again as somebody else gets
        // the same answer.
        return { code: 'E_LOCAL_ONLY', args: { path: req.path } }
    }

    // The API is bound to the session after the session exists, so a phone
    // that connects in those seconds meets a handler saying so. An answer,
    // not a refusal — and the box's own body, because the app reads a status
    // here and nothing else.
    if (req.booting) return json(503, { error: 'the box is still starting' })

    return this.#route(req, matched)
  }

  #route(
    req: {
      method: string
      path: string
      query: Record<string, string>
      body: Uint8Array | null
      role: Role
    },
    matched: Matched
  ): ApiAnswer {
    const route = matched.pattern

    if (route === 'GET /api/status') return this.#status()
    if (route === 'GET /api/control/journal') return json(200, simulatedJournal(this.#opts.now(), req.query, 'lynx', 'easee'))
    if (route === 'GET /api/planner/prefs') {
      return json(200, this.#plannerPrefs?.() ?? {
        forecast_trust: 'balanced',
        battery_export: 'unknown',
        safety_k: 0.3,
        mapped_k: 0.3,
        mapped_mode: 'planner_passive_arbitrage',
      })
    }
    if (route === 'GET /api/energy/daily') return this.#energyDaily(req.query)
    if (route === 'GET /api/savings/daily') return this.#savingsDaily(req.query)
    if (route === 'GET /api/energy/history') return this.#energyHistory(req.query)
    if (route === 'GET /api/loadpoints') return this.#loadpoints()
    if (route === 'GET /api/cars') return this.#cars(req.role)
    if (route === 'GET /api/mpc/plan') return this.#mpcPlan()
    if (route === 'POST /api/loadpoints/{id}/vehicle') {
      if (matched.params['id'] !== 'carport') return json(404, { error: 'Unknown charger' })
      let body: { capacity_wh?: unknown }
      try { body = JSON.parse(new TextDecoder().decode(req.body ?? new Uint8Array())) }
      catch { return json(400, { error: 'Enter a valid battery size' }) }
      const capacity = body.capacity_wh
      if (typeof capacity !== 'number' || !Number.isFinite(capacity) || capacity < 1000 || capacity > 300000) return json(400, { error: 'Enter a battery size from 1 to 300 kWh' })
      this.#vehicleCapacityWh = capacity
      return json(200, { ok: true, vehicle_capacity_wh: capacity, capacity_source: 'configured' })
    }
    if (route === 'PUT /api/loadpoints/{id}/schedule') {
      return this.#putSchedule(matched.params['id'] ?? '', req.body)
    }
    if (route === 'DELETE /api/loadpoints/{id}/schedule') {
      return this.#clearSchedule(matched.params['id'] ?? '')
    }

    if (route === 'GET /api/notifications/vapid') {
      // Public by design — it is in every push request the box signs — and
      // fixed, the way a box's is fixed: rotating it would orphan every
      // subscription made under the old one.
      return json(200, { public_key: SIM_VAPID_PUBLIC })
    }
    if (route === 'POST /api/notifications/subscriptions') {
      return this.#pushSubscribe(req.body)
    }
    if (route === 'DELETE /api/notifications/subscriptions/{id}') {
      return this.#pushUnsubscribe(matched.params['id'] ?? '')
    }
    if (route === 'PUT /api/notifications/rules') return this.#putPushRules(req.body)
    if (route === 'GET /api/notifications/rules') return this.#getPushRules()
    if (route === 'POST /api/notifications/test') {
      // Sent to every stored row, and zero rows is zero sends rather than a
      // fault: the box answers what it did, not what it wishes it could.
      this.#testPushes += 1
      return json(200, { status: 'sent', to: this.#pushSubscriptions.size })
    }
    if (route === 'GET /api/notifications/history') return this.#pushHistory()
    if (route === 'POST /api/restart') {
      this.#restarts += 1
      return json(202, { status: 'restarting' })
    }
    if (route === 'GET /api/cloud' || route === 'GET /api/cloud/stats-policy' || route === 'POST /api/cloud/grant') {
      if (req.role !== ROLE_OWNER) return json(403, { error: "only this home's owner can see or change FTW Cloud" })
      if (route === 'GET /api/cloud') return json(200, this.#cloudStatus())
      if (route === 'GET /api/cloud/stats-policy') {
        return json(200, {
          available: false,
          policy: SIM_STATS_POLICY,
          cloud_scopes: [...CLOUD_SCOPES],
          cloud_policy: SIM_CLOUD_POLICY,
          cloud_includes_statistics: true,
        })
      }
      return this.#cloudGrant(req.body)
    }
    if (route === 'GET /api/research/share') return json(200, this.#researchStatus(true))
    if (route === 'POST /api/research/share') return this.#researchSet(req.body)

    const update = this.#opts.update
    if (update && route === 'GET /api/version/check') return answer(update.check())
    if (update && route === 'GET /api/version/update/status') return answer(update.statusAnswer())
    if (update && route === 'GET /api/components') return answer(update.components())
    if (update && route === 'POST /api/version/update') {
      let body: { retry?: unknown } | null = null
      try {
        if (req.body && req.body.length > 0) body = JSON.parse(new TextDecoder().decode(req.body))
      } catch {
        return json(400, { error: 'invalid JSON' })
      }
      return answer(update.start(body, this.#opts.restart ?? (() => {})))
    }

    // A real read whose answer this session cannot carry. Refused by class at
    // the status line, never by a list of paths, so a route added next year
    // that streams an archive meets it without anyone remembering.
    if (route === 'GET /api/research/load/dump') {
      return { status: 200, contentType: 'application/gzip', body: new Uint8Array(4096) }
    }

    // The members endpoints check a scope inside the handler, and this is the
    // one place the nine registry scopes still govern an HTTP path. They are
    // not stretched across 124 routes — that map is exactly the list that
    // rots — but who may see and change a household's roster is a question
    // the roster's own handler is entitled to ask.
    //
    // A refusal here is a STATUS, not an error code, because a handler ran.
    // That is the app's whole rule for telling the two apart.
    if (route === 'GET /api/app-link/devices') {
      if (!roleHasScope(req.role, 'ftw.members.read')) return forbidden()
      // The box's own field names, not this file's. `appenroll.DeviceInfo`
      // marshals snake_case, and an app built against camelCase here would
      // render "not seen yet" against every row of a real box while every
      // test in this tree passed.
      return json(200, {
        devices: this.#devices.map((d) => ({
          id: d.id,
          role: d.role,
          added_at_ms: d.addedAtMs,
          last_seen_ms: d.lastSeenMs,
        })),
      })
    }
    if (route === 'POST /api/app-link/pairing') {
      if (!roleHasScope(req.role, 'ftw.members.write')) return forbidden()
      return this.#mintPairing(req.body)
    }

    if (route === 'DELETE /api/app-link/devices/{id}') {
      if (!roleHasScope(req.role, 'ftw.members.write')) return forbidden()
      return this.#revoke(matched.params['id'] ?? '')
    }

    // A route this simulator prices but does not implement. It cannot happen
    // on a box, where a tier is written on the same line as the handler, and
    // no test should lean on it.
    return json(404, { error: 'not found' })
  }

  /** GET /api/cloud as cloudlink.Status marshals it, the fields an app reads. */
  #cloudStatus(): Record<string, unknown> {
    const accepted = this.#cloud.on && this.#cloud.policy === SIM_CLOUD_POLICY
    return {
      state: this.#cloud.on ? 'on' : 'off',
      cloudPolicy: this.#cloud.policy,
      cloudTermsAccepted: accepted,
      statisticsPolicy: accepted ? SIM_STATS_POLICY : '',
      statisticsActive: accepted,
      connected: this.#cloud.on,
    }
  }

  /** POST /api/cloud/grant {scopes, policy}: the current terms and Cloud scopes only. */
  #cloudGrant(raw: Uint8Array | null): ApiAnswer {
    this.#cloudGrants += 1
    let body: { scopes?: unknown; policy?: unknown }
    try {
      body = JSON.parse(new TextDecoder().decode(raw ?? new Uint8Array()))
    } catch {
      return json(400, { error: 'send {scopes, policy}' })
    }
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    if (body.policy !== SIM_CLOUD_POLICY || scopes.length === 0 || !scopes.every((s) => CLOUD_SCOPES.includes(s))) {
      return json(400, { error: 'grant request: unknown policy or scope' })
    }
    this.#cloud = { on: true, policy: SIM_CLOUD_POLICY }
    return json(200, this.#cloudStatus())
  }

  /**
   * GET /api/research/share as research.Status marshals it, plus `asked`.
   *
   * A box sends the days it holds in the background after a yes, and the
   * deletions after a no, so the POST's answer says neither has happened and
   * the next read says both have.
   */
  #researchStatus(read: boolean): Record<string, unknown> {
    const r = this.#research
    if (read && r.sharing) r.sentDays = SIM_RESEARCH_DAYS
    if (read) r.deletesPending = 0
    return {
      sharing: r.sharing,
      allowed: r.allowed,
      asked: r.asked,
      ...(r.sharing ? { research_id: SIM_RESEARCH_ID } : {}),
      endpoint: 'https://research.ftw.energy',
      sent_episodes: r.sentDays,
      backfill_done: r.sharing && r.sentDays > 0,
      deletes_pending: r.deletesPending,
      stop_deletes: r.stopDeletes,
      ...(r.sentDays > 0 ? { last_upload_ms: this.#opts.now() } : {}),
    }
  }

  /** POST /api/research/share {"sharing": bool}. Off queues the deletion of
   *  what was sent only under the old promise. Either answer marks the home
   *  as asked. */
  #researchSet(raw: Uint8Array | null): ApiAnswer {
    let body: { sharing?: unknown }
    try {
      body = JSON.parse(new TextDecoder().decode(raw ?? new Uint8Array()))
    } catch {
      body = {}
    }
    this.#researchAnswers.push(body)
    if (typeof body.sharing !== 'boolean') {
      return json(400, { error: 'send {"sharing": true} or {"sharing": false}' })
    }
    const r = this.#research
    if (body.sharing && !r.sharing) r.sentDays = 0
    if (!body.sharing && r.sharing && r.stopDeletes) r.deletesPending += 1
    r.sharing = body.sharing
    r.asked = true
    return json(200, this.#researchStatus(false))
  }

  /**
   * The dashboard's own snapshot. Field names match handleStatus: snake_case,
   * SoC as a 0–1 fraction, energy.today in watt-hours, one object per driver.
   */
  #status(): ApiAnswer {
    const now = this.#opts.now()
    const live = this.#opts.liveReading?.()
    const door = this.#opts.loadpointState?.() ?? { holdW: null, boostActive: false }
    let r = live ?? sample(this.#opts.house, now, DAY_ANCHOR_PERMILLE, this.#opts.ceilingW)
    if (!live && door.holdW !== null) {
      r = { ...r, evW: door.holdW, gridW: r.gridW - r.evW + door.holdW }
    }

    const todayMidnight = new Date(now).setHours(0, 0, 0, 0)
    const today = this.#integrate(todayMidnight, now)

    const drivers: Record<string, Record<string, unknown>> = {}
    if (this.#opts.house.pvPeakW > 0) {
      drivers['sungrow'] = { status: 'ok', pv_w: r.pvW }
    }
    if (this.#opts.house.batteryCapacityWh > 0) {
      drivers['lynx'] = {
        status: 'ok',
        bat_w: r.batteryW,
        bat_soc: r.batterySocPermille / 1000,
      }
    }
    drivers['easee'] = { status: 'ok', ev_w: r.evW }

    return json(200, {
      grid_w: r.gridW,
      pv_w: r.pvW,
      bat_w: r.batteryW,
      ev_w: r.evW,
      load_w: r.loadW,
      bat_soc: r.batterySocPermille / 1000,
      fuse: {
        max_amps: this.#opts.house.fuseA,
        phases: this.#opts.house.phases,
        voltage: 230,
      },
      phase_amps: Array.from(
        { length: this.#opts.house.phases },
        () => r.gridW / 230 / this.#opts.house.phases,
      ),
      phase_powers: Array.from(
        { length: this.#opts.house.phases },
        () => r.gridW / this.#opts.house.phases,
      ),
      energy: { today },
      drivers,
      control_feedback: [
        ...(this.#opts.house.batteryCapacityWh > 0 ? [{ ...controlFeedback('lynx', 'battery', r.batteryW, now), ...this.#opts.batteryControl?.() }] : []),
        controlFeedback('easee', 'ev', r.evW, now),
      ],
    })
  }

  /**
   * The charger, from the same house the live view samples.
   *
   * Same generator, same seed, same minute — the panel's "charging at
   * 7.3 kW" and the hero's EV bubble must read as one household. The car
   * plugs in after the commute and charges 17:00–19:30, exactly the window
   * `sample` gives `evW` to, and the session meter integrates that window.
   *
   * Field names are the box's own: `loadpoint.State` marshals snake_case,
   * and an app built against camelCase here would render blanks against
   * every real box while this tree stayed green. `current_soc` is a
   * fraction and its source is `inferred`: an easee without a car API does
   * not know the car's level, and the box estimates one from energy
   * delivered rather than serving none — which is what its own page
   * prefills the slider with, and what this app's panel must meet.
   */
  #loadpoints(): ApiAnswer {
    const now = this.#opts.now()
    const r = sample(this.#opts.house, now, 500, this.#opts.ceilingW)
    // What the door has done overrides what the generator would do — the
    // stream applies the same override, so both surfaces tell one story.
    const door = this.#opts.loadpointState?.() ?? {
      holdW: null,
      boost: null,
      boostStop: null,
      soc: 0,
      surplusOnly: false,
    }
    const powerW = door.holdW ?? r.evW
    const d = new Date(now)
    const hourOfDay = d.getUTCHours() + d.getUTCMinutes() / 60

    const pluggedIn = evPluggedIn(now)
    // On a box that keeps cars the charger names the car on it, shows that
    // car's level, and plans for that car's goal.
    const cars = this.#opts.cars?.() ?? null
    cars?.cable(pluggedIn, now)
    const goal = cars?.pluggedGoal() ?? null
    // A visitor's plug-in, and an empty bay, plan for no goal.
    const schedule = cars
      ? goal
        ? { soc: goal.targetPermille / 1000, time_of_day_min: goal.readyByMin, recurring: goal.days !== 0, days: goal.days === 0x7f ? 0 : goal.days }
        : null
      : this.#schedule

    // What the session has delivered so far: the charging window is flat
    // ~7.2 kW, so the meter is minutes-into-window times that rate.
    const windowStartMs = new Date(now).setUTCHours(17, 0, 0, 0)
    const chargedMinutes =
      hourOfDay >= 17
        ? Math.min(now - windowStartMs, 2.5 * 3_600_000) / 60_000
        : hourOfDay < 7
          ? 150
          : 0
    const sessionWh = Math.round((chargedMinutes / 60) * 7200)

    return json(200, {
      enabled: true,
      loadpoints: [
        {
          id: 'carport',
          driver_name: 'easee',
          vehicle_capacity_wh: this.#vehicleCapacityWh,
          capacity_source: 'configured',
          plugged_in: pluggedIn,
          // The box's zero values for an empty bay; it omits an empty source.
          current_soc: pluggedIn ? door.soc : 0,
          ...(pluggedIn ? { soc_source: 'inferred' } : {}),
          current_power_w: powerW,
          control_feedback: controlFeedback('easee', 'ev', powerW, now),
          delivered_wh_session: pluggedIn ? sessionWh : 0,
          target_soc: typeof schedule?.soc === 'number' ? schedule.soc : 0,
          updated_at_ms: now,
          min_charge_w: 4140,
          max_charge_w: 11000,
          phases: 3,
          voltage_v: 230,
          manual_active: door.holdW !== null,
          // Zero is a pause; the manual status still names it if a box omits zero watts.
          ...(door.holdW !== null ? { manual_charge_w: door.holdW } : {}),
          ...(door.holdW === 0 ? { manual: { active: true, state: 'paused', requested_a: 0 } } : {}),
          // The box's BatteryBoostStatus, in its three states.
          battery_boost: door.boost
            ? {
                state: 'active',
                active: true,
                expires_at_ms: door.boost.expiresAtMs,
                min_battery_soc: door.boost.minBatterySoc,
              }
            : door.boostStop
              ? {
                  state: 'stopped',
                  active: false,
                  stop_reason: door.boostStop.reason,
                  stopped_at_ms: door.boostStop.atMs,
                }
              : { state: 'inactive', active: false },
          surplus_only: door.surplusOnly,
          schedule: schedule
            ? { ...schedule, time_of_day_min_utc: this.#utcMinute(schedule['time_of_day_min'] as number) }
            : { soc: 0, time_of_day_min_utc: 0, recurring: false },
          ...(cars?.chargerFields(pluggedIn) ?? {}),
        },
      ],
    })
  }

  /**
   * GET /api/cars: every car the box keeps, and the ids an owner removed. A
   * caller without ftw.cars.read sees no sources, as the box redacts them. A
   * box from before cars keeps none.
   */
  #cars(role: Role): ApiAnswer {
    const cars = this.#opts.cars?.() ?? null
    if (!cars) return json(200, { cars: [], removed: [] })
    const now = this.#opts.now()
    cars.cable(evPluggedIn(now), now)
    return json(200, cars.answer(now, roleHasScope(role, 'ftw.cars.read')))
  }

  /**
   * Store or clear the standing instruction, validated as the box's
   * `applyLoadpointSchedule` validates it. The days mask arrived with
   * srcfl/ftw#869: seven bits, Monday first, zero meaning every day.
   */
  #putSchedule(id: string, body: Uint8Array | null): ApiAnswer {
    if (id !== 'carport') return json(404, { error: 'loadpoint not found' })
    if (!body || body.length === 0) return json(400, { error: 'a schedule or null' })

    let parsed: unknown
    try {
      parsed = JSON.parse(new TextDecoder().decode(body))
    } catch {
      return json(400, { error: 'invalid schedule' })
    }
    if (parsed === null) {
      this.#schedule = null
      return json(200, { ok: true })
    }
    if (typeof parsed !== 'object') return json(400, { error: 'invalid schedule' })

    const s = parsed as Record<string, unknown>
    const min = s['time_of_day_min_utc'] ?? 0
    if (typeof min !== 'number' || min < 0 || min >= 1440) {
      return json(400, { error: 'time_of_day_min_utc must be 0..1439' })
    }
    // The household clock wins; an older client sends only the UTC minute.
    const clock = s['time_of_day_min'] ?? this.#clock(min)
    if (typeof clock !== 'number' || clock < 0 || clock >= 1440) {
      return json(400, { error: 'time_of_day_min must be 0..1439' })
    }
    const days = s['days']
    if (days !== undefined && (typeof days !== 'number' || days < 0 || days > 127)) {
      return json(400, { error: 'days must be a 7-bit weekday mask (0..127, bit 0 = Monday)' })
    }
    const soc = typeof s['soc'] === 'number' ? s['soc'] : typeof s['soc_pct'] === 'number' ? s['soc_pct'] / 100 : 0
    if (soc < 0 || soc > 1) return json(400, { error: 'soc must be between 0 and 1' })
    const { soc_pct: _legacy, time_of_day_min_utc: _utc, ...fields } = s
    this.#schedule = { ...fields, soc, time_of_day_min: clock }
    return json(200, { ok: true })
  }

  /**
   * The household clock and its UTC minute today, as the box converts
   * them. The sim's house keeps this browser's zone.
   */
  #clock(minUtc: number): number {
    const d = new Date(this.#opts.now())
    d.setUTCHours(Math.floor(minUtc / 60), minUtc % 60, 0, 0)
    return d.getHours() * 60 + d.getMinutes()
  }

  #utcMinute(clock: number): number {
    const d = new Date(this.#opts.now())
    d.setHours(Math.floor(clock / 60), clock % 60, 0, 0)
    return d.getUTCHours() * 60 + d.getUTCMinutes()
  }

  #clearSchedule(id: string): ApiAnswer {
    if (id !== 'carport') return json(404, { error: 'loadpoint not found' })
    this.#schedule = null
    return json(200, { ok: true })
  }

  /**
   * Store where to send this phone's pushes, as the box stores it: upserted
   * by endpoint, so a phone re-registering after an eviction gets its own
   * row back rather than a twin the box would post to twice.
   */
  #pushSubscribe(body: Uint8Array | null): ApiAnswer {
    const asked = jsonBody(body)
    const endpoint = typeof asked['endpoint'] === 'string' ? asked['endpoint'] : ''
    const keys =
      typeof asked['keys'] === 'object' && asked['keys'] !== null
        ? (asked['keys'] as Record<string, unknown>)
        : {}
    if (
      endpoint === '' ||
      typeof keys['p256dh'] !== 'string' ||
      keys['p256dh'] === '' ||
      typeof keys['auth'] !== 'string' ||
      keys['auth'] === ''
    ) {
      return json(400, { error: 'a subscription needs an endpoint and both keys' })
    }

    let row = this.#pushSubscriptions.get(endpoint)
    if (!row) {
      row = { id: `push-${this.#nextPushId++}` }
      this.#pushSubscriptions.set(endpoint, row)
    }
    return json(200, { id: row.id })
  }

  #pushUnsubscribe(id: string): ApiAnswer {
    for (const [endpoint, row] of this.#pushSubscriptions) {
      if (row.id !== id) continue
      this.#pushSubscriptions.delete(endpoint)
      return json(200, { status: 'removed' })
    }
    return json(404, { error: 'that phone is not subscribed' })
  }

  /**
   * Which kinds to send, merged the way the box merges: only the kinds the
   * body names change, so an app that knows four kinds cannot silently turn
   * a fifth back on by saving. The answer is the whole stored document.
   */
  #putPushRules(body: Uint8Array | null): ApiAnswer {
    const asked = jsonBody(body)
    // First touch seeds the full disabled default set, exactly as the box
    // does — so even an empty PUT answers with every rule there is.
    const doc = this.#pushRules ?? this.#seededRules()

    const events = asked['events']
    if (events !== undefined && !Array.isArray(events)) {
      return json(400, { error: 'events must be a list of rules' })
    }
    for (const entry of events ?? []) {
      if (typeof entry !== 'object' || entry === null) {
        return json(400, { error: 'events must be a list of rules' })
      }
      const rule = entry as Record<string, unknown>
      const type = rule['type']
      if (typeof type !== 'string' || !RULE_TYPES.includes(type)) {
        return json(400, { error: `unknown rule type: ${String(type)}` })
      }
      if (typeof rule['enabled'] !== 'boolean') {
        return json(400, { error: `rule for ${type} must say enabled` })
      }
      // Wholesale, as the box replaces it. A partial entry visibly wipes
      // the seeded thresholds, which is the behaviour the app must respect
      // by always sending whole entries.
      const at = doc.events.findIndex((e) => e['type'] === type)
      doc.events[at === -1 ? doc.events.length : at] = { ...rule }
    }
    if (asked['enabled'] !== undefined) doc.enabled = asked['enabled'] === true

    this.#pushRules = doc
    return json(200, { enabled: doc.enabled, events: doc.events })
  }

  /** The effective document, rendered without writing — a GET that writes lies. */
  #getPushRules(): ApiAnswer {
    const doc = this.#pushRules ?? this.#seededRules()
    return json(200, { enabled: doc.enabled, events: doc.events })
  }

  /**
   * What this box has sent, newest first, exactly as it went out: rendered
   * title and body, because that is what was shown and the record of an
   * interruption is the interruption's own words.
   */
  #pushHistory(): ApiAnswer {
    const now = this.#opts.now()
    return json(200, {
      events: [
        {
          kind: 'charging.session_complete',
          title: 'Car charged',
          body: '38.4 kWh delivered — ready to go.',
          at_ms: now - 11 * 3_600_000,
        },
        {
          kind: 'update.installed',
          title: 'FTW is updated',
          body: 'Your box now runs v0.164.0-beta.1. Everything came back after the restart.',
          at_ms: now - 2 * DAY_MS,
        },
      ],
    })
  }

  /**
   * The optimiser's plan for the charger, derived from the same window.
   *
   * Quarter-hour slots over the next day, with `loadpoint_power_w` set in
   * the slots the house's own generator would charge in. The box's real
   * planner prices every slot; this one carries only what the app draws —
   * a slot missing a price is a case the store must already survive,
   * because a box mid-replan serves exactly that.
   */
  #mpcPlan(): ApiAnswer {
    const now = this.#opts.now()
    const slotMs = 15 * 60_000
    const first = Math.floor(now / slotMs) * slotMs

    // The forecast the planner worked from, and its own reckoning against
    // no battery, from the plan the box holds: the same house, the same sun.
    const plan = this.#opts.plan?.()
    const slots = plan?.slots ?? []
    const actions = []
    let cost = 0
    let none = 0
    for (let i = 0; i < 96; i++) {
      const startMs = first + i * slotMs
      const h = new Date(startMs).getUTCHours() + new Date(startMs).getUTCMinutes() / 60
      const charging = h >= 17 && h < 19.5
      const slot = slots[i]
      const reading = sample(this.#opts.house, startMs, slot?.socPermille ?? 500, this.#opts.ceilingW)
      if (slot?.priceMinor != null) {
        const kwh = slotMs / 3_600_000_000
        cost += Math.max(0, slot.gridW ?? 0) * kwh * slot.priceMinor
        none += Math.max(0, reading.loadW + reading.pvW) * kwh * slot.priceMinor
      }
      actions.push({
        slot_start_ms: startMs,
        slot_len_min: 15,
        ems_mode: charging ? 'charge' : 'idle',
        reason: charging ? 'charge from cheap grid' : 'hold',
        loadpoint_power_w: { carport: charging ? 7200 : 0 },
        loadpoint_soc_pct_by_id: {},
        forecast_pv_w: Math.abs(reading.pvW),
        forecast_load_w: reading.loadW,
        ...(slot?.socPermille != null ? { soc: slot.socPermille / 1000 } : {}),
      })
    }

    return json(200, {
      enabled: true,
      plan: {
        generated_at_ms: now,
        horizon_slots: actions.length,
        actions,
        // What the plan leaves short of the car's goal: nothing, here.
        loadpoint_shortfall_wh: { carport: 0 },
        ...(plan ? {
          total_cost_ore: Math.round(cost),
          initial_soc: (slots[0]?.socPermille ?? 500) / 1000,
          baselines: { no_battery_ore: Math.round(none) },
        } : {}),
      },
    })
  }

  /**
   * Daily energy, integrated from the same house the live view samples.
   *
   * Same generator, same seed, same minute — so the figure under "used at
   * home" for yesterday is the area under yesterday's line on the chart. A
   * separate history generator would drift, and the first person to notice
   * would be someone comparing two screens of their own home.
   *
   * Every figure is a positive magnitude in watt-hours, as the box's own
   * `DailyEnergy` produces them: import is grid above zero, export is the
   * size of grid below zero, and solar is the size of a PV reading that is
   * never positive. The wire's sign convention is right for the wire; a
   * household reads "bought" and "sold".
   */
  #energyDaily(query: Record<string, string>): ApiAnswer {
    let days = 7
    const asked = Number.parseInt(query['days'] ?? '', 10)
    if (Number.isFinite(asked) && asked > 0) days = asked
    if (days > 90) days = 90

    const nowMs = this.#opts.now()
    const todayMidnight = new Date(nowMs).setHours(0, 0, 0, 0)

    const out = []
    for (let i = days - 1; i >= 0; i--) {
      const dayStart = new Date(todayMidnight).setDate(new Date(todayMidnight).getDate() - i)
      const dayEnd = Math.min(new Date(dayStart).setDate(new Date(dayStart).getDate() + 1), nowMs)
      out.push({ day: dayKey(dayStart), ...this.#integrate(dayStart, dayEnd) })
    }

    return json(200, { days: out, tz: 'Local' })
  }

  /**
   * Site savings vs a no-PV/no-battery baseline, as handleSavingsDaily
   * answers them. Costs are in öre. The numbers are a shape, not a tariff
   * model: enough for the compact card to have something true to print.
   * Since srcfl/ftw#2144 the saving compares only the time the box knew
   * the home's use, and `actual_cost_ore` stays the whole bill.
   */
  #savingsDaily(query: Record<string, string>): ApiAnswer {
    let days = 7
    const asked = Number.parseInt(query['days'] ?? '', 10)
    if (Number.isFinite(asked) && asked > 0) days = asked
    if (days > 90) days = 90

    const nowMs = this.#opts.now()
    const todayMidnight = new Date(nowMs).setHours(0, 0, 0, 0)
    type Sums =
      | 'import_wh'
      | 'export_wh'
      | 'load_wh'
      | 'actual_cost_ore'
      | 'compared_actual_cost_ore'
      | 'baseline_cost_ore'
      | 'saved_ore'
      | 'expected_ms'
      | 'history_covered_ms'
      | 'priced_covered_ms'
    const known = Math.min(1, Math.max(0, this.#opts.homeKnownShare?.() ?? 1))
    const out: (Record<Sums, number> & Record<string, number | string>)[] = []
    for (let i = days - 1; i >= 0; i--) {
      const dayStart = new Date(todayMidnight).setDate(new Date(todayMidnight).getDate() - i)
      const dayEnd = Math.min(new Date(dayStart).setDate(new Date(dayStart).getDate() + 1), nowMs)
      const e = this.#integrate(dayStart, dayEnd)
      const baselineOre = Math.round((e.load_wh / 1000) * 150 * known)
      const importOre = Math.round((e.import_wh / 1000) * 150)
      const exportOre = Math.round((e.export_wh / 1000) * 60)
      const actualOre = importOre - exportOre
      const comparedOre = Math.round(actualOre * known)
      const expectedMs = dayEnd - dayStart
      out.push({
        day: dayKey(dayStart),
        ...e,
        import_cost_ore: importOre,
        export_revenue_ore: exportOre,
        actual_cost_ore: actualOre,
        compared_actual_cost_ore: comparedOre,
        baseline_cost_ore: baselineOre,
        saved_ore: baselineOre - comparedOre,
        expected_ms: expectedMs,
        history_covered_ms: Math.round(expectedMs * known),
        priced_covered_ms: Math.round(expectedMs * known),
        history_coverage_pct: known,
        priced_coverage_pct: known,
        resolution: 'slot',
      })
    }
    // Core's totals: its own sums over the days, which the app shows as the
    // week's and the month's figures rather than adding money up itself.
    const sum = (key: Sums) => out.reduce((total, row) => total + row[key], 0)
    const expectedMs = sum('expected_ms')
    const share = (key: Sums) => (expectedMs > 0 ? sum(key) / expectedMs : 0)
    const totals = {
      import_wh: sum('import_wh'),
      export_wh: sum('export_wh'),
      load_wh: sum('load_wh'),
      actual_cost_ore: sum('actual_cost_ore'),
      compared_actual_cost_ore: sum('compared_actual_cost_ore'),
      baseline_cost_ore: sum('baseline_cost_ore'),
      saved_ore: sum('saved_ore'),
      expected_ms: expectedMs,
      history_covered_ms: sum('history_covered_ms'),
      priced_covered_ms: sum('priced_covered_ms'),
      history_coverage_pct: share('history_covered_ms'),
      priced_coverage_pct: share('priced_covered_ms'),
    }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local'
    return json(200, { days: out, totals, tz, value_scope: 'site_total' })
  }

  /**
   * The energy ledger, as handleEnergyHistory answers it: here only the
   * car's hours, the one flow the app reads, in Core's row shape. A bucket
   * still filling counts what has charged so far.
   */
  #energyHistory(query: Record<string, string>): ApiAnswer {
    const nowMs = this.#opts.now()
    const asked = (key: string) => {
      const n = Number(query[key])
      return Number.isFinite(n) && query[key] !== '' ? n : null
    }
    const until = Math.min(nowMs, asked('until') ?? nowMs)
    const since = asked('since') ?? until - DAY_MS
    const HOUR_MS = 3_600_000
    const STEP_MS = 5 * 60_000
    const points = []
    for (let start = Math.floor(since / HOUR_MS) * HOUR_MS; start < until; start += HOUR_MS) {
      let wh = 0
      let samples = 0
      for (let t = start; t < Math.min(start + HOUR_MS, until); t += STEP_MS) {
        wh += (sample(this.#opts.house, t, DAY_ANCHOR_PERMILLE, this.#opts.ceilingW).evW * STEP_MS) / HOUR_MS
        samples += 1
      }
      if (wh <= 0) continue
      points.push({
        schema_version: 1,
        asset_id: 'system',
        flow: 'vehicle_charge',
        bucket_start_ms: start,
        bucket_len_ms: HOUR_MS,
        energy_wh: Math.round(wh),
        source: 'meter',
        quality: 'measured',
        provenance: 'driver',
        sample_count: samples,
      })
    }
    return json(200, {
      schema_version: 1,
      scope: 'system',
      asset_id: '',
      since_ms: since,
      until_ms: until,
      requested_bucket_len_ms: HOUR_MS,
      limit_unit: 'buckets',
      truncated: false,
      points,
    })
  }

  #integrate(fromMs: number, toMs: number) {
    let importWh = 0
    let exportWh = 0
    let pvWh = 0
    let chargedWh = 0
    let dischargedWh = 0
    let loadWh = 0

    // Re-anchored at each UTC midnight, exactly as the history tiles are, and
    // replayed from that midnight so the state of charge arrives at `fromMs`
    // the same way whichever window is asked for.
    let soc = DAY_ANCHOR_PERMILLE
    let day = Math.floor(fromMs / DAY_MS)
    const hours = DAILY_STEP_MS / 3_600_000

    for (let t = day * DAY_MS; t < toMs; t += DAILY_STEP_MS) {
      const d = Math.floor(t / DAY_MS)
      if (d !== day) {
        day = d
        soc = DAY_ANCHOR_PERMILLE
      }

      const r = sample(this.#opts.house, t, soc, this.#opts.ceilingW)
      soc = stepSoc(this.#opts.house, soc, r.batteryW, DAILY_STEP_MS)
      if (t < fromMs) continue

      if (r.gridW > 0) importWh += r.gridW * hours
      else exportWh += -r.gridW * hours
      pvWh += -r.pvW * hours
      if (r.batteryW > 0) chargedWh += r.batteryW * hours
      else dischargedWh += -r.batteryW * hours
      loadWh += (r.loadW + r.evW) * hours
    }

    return {
      import_wh: importWh,
      export_wh: exportWh,
      pv_wh: pvWh,
      bat_charged_wh: chargedWh,
      bat_discharged_wh: dischargedWh,
      load_wh: loadWh,
    }
  }

  /**
   * Mint a pairing code, with the role it will stamp on whoever spends it.
   *
   * One live code at a time, which is already the box's rule: minting an
   * invite cancels a pending owner code and the reverse. The role is the
   * box's memory, never a field in the payload — a role the holder could edit
   * is not a role.
   *
   * READ FROM THE BODY, AND NEVER DEFAULTED. Both of those are the box's, and
   * this file got both wrong in the same way the app did — it read the role
   * out of the query string and fell back to owner. So the app asked for a
   * viewer in a place the box does not read, this simulator agreed, every test
   * here passed, and against a real box the same request minted an owner. A
   * peer that shares the app's misreading is worse than no peer at all.
   *
   * Over a session the box grants a viewer and nothing else; an owner is
   * admitted at the box, in the house. This is a session, so that is the only
   * role this endpoint can produce here.
   */
  #mintPairing(body: Uint8Array | null): ApiAnswer {
    const asked = jsonBody(body)
    const role = typeof asked['role'] === 'string' ? asked['role'] : ''
    if (role === '') {
      return json(400, { error: 'say which kind of access this is for' })
    }
    if (role !== ROLE_VIEWER) {
      return json(403, {
        error:
          'from the app you can let someone view this home. ' +
          'Making another owner is done on the box, at home.',
      })
    }
    // A code to read down a phone line is minted at the box and nowhere else.
    //
    // Forty bits are safe to say out loud because of what surrounds them, and
    // the load-bearing part is that every minting costs somebody a walk to the
    // box: five wrong guesses burn a code, and asking for another needs a
    // person in the room. One mintable from a phone anywhere in the world
    // takes that argument away, and buys nothing — a typed code carries the
    // pairing code alone, so it re-admits a phone that already holds the box's
    // key and cannot let a guest's phone in.
    //
    // Every request this file sees arrived over a session; there is no LAN
    // door in a simulator. So this is refused here always, exactly as the box
    // refuses it whenever the caller came in this way. It used to be minted,
    // and a spoken-code screen built against that would have met a 403 on
    // every real box with every test in this tree green.
    if (asked['kind'] === appPairingKindSpoken) {
      return json(403, { error: 'a code to read aloud is made on the box, at home.' })
    }

    this.#pairing = { code: randomHex(32), role, expiresAtMs: this.#opts.now() + PAIRING_TTL_MS }

    // Built with the app's own encoder rather than assembled from a template.
    // A payload this app's parser would reject is a payload no phone could
    // scan off the screen showing it, and the whole of what the sharing
    // screen does is put one on a screen to be scanned.
    //
    // `code` is absent, not empty: the box marks it omitempty and a QR
    // payload must never be offered as text.
    return json(200, {
      url: buildEnrollmentUrl({
        boxStaticPublic: crypto.getRandomValues(new Uint8Array(32)),
        pairingCode: crypto.getRandomValues(new Uint8Array(16)),
        rendezvousSecret: crypto.getRandomValues(new Uint8Array(32)),
        lanHint: '',
      }),
      role,
      expires_at_ms: this.#pairing.expiresAtMs,
    })
  }

  #revoke(id: string): ApiAnswer {
    const row = this.#devices.find((d) => d.id === id)
    if (!row) return json(404, { error: 'that phone is no longer paired' })

    // Refused in the enrolment layer rather than at the API, so the box's own
    // web page cannot do what the app cannot.
    //
    // Two keys, exactly as the box writes them: a sentence for the box's own
    // page, which has nobody else to write one, and a NAME for the app, which
    // owns all of its own prose. The name is the only part the app may read.
    const owners = this.#devices.filter((d) => d.role === ROLE_OWNER)
    if (row.role === ROLE_OWNER && owners.length === 1) {
      return json(409, {
        error:
          'that is the only phone that can change anything here. ' +
          'Pair another owner first, then remove this one.',
        code: 'E_LAST_OWNER_PROTECTED',
      })
    }

    this.#devices = this.#devices.filter((d) => d.id !== id)
    return json(200, { status: 'removed' })
  }
}

/** One device doing as FTW asked, in the shape of Core's control_feedback. */
function controlFeedback(driver: string, kind: string, watts: number, now: number) {
  return {
    driver, kind, mode: 'planner_arbitrage', status: 'following', reason: 'power_observed', severity: 'info', evidence: 'measured',
    readings_fresh: true, requested_w: watts, sent_w: watts, readback_w: watts, actual_w: watts,
    command_at_ms: now - 4_000, observed_at_ms: now - 1_000, site_confirmation: 'device_response_unconfirmed',
    ...(kind === 'battery' ? { on_plan: true } : {}),
  }
}

/**
 * Whether a path is one the passthrough will carry at all.
 *
 * Refused before anything else looks at it. A traversal or a second query
 * string is not a path the box would have routed — and a tier decided over a
 * string that can still carry a `?` is a parser bug that becomes a privilege
 * bug.
 */
export function badPath(path: string): boolean {
  if (!path.startsWith('/api/')) return true
  if (path.includes('..') || path.includes('//')) return true
  if (path.includes('?') || path.includes('#')) return true
  return false
}

/**
 * A request body, read as JSON.
 *
 * A body that will not parse says nothing about what was asked for, which is
 * the same position as a body that named nothing — and the box treats them the
 * same way for the same reason: what a caller did not say is a question, not a
 * blank to fill in on their behalf.
 */
function jsonBody(body: Uint8Array | null): Record<string, unknown> {
  if (!body || body.length === 0) return {}
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(body))
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

function dayKey(atMs: number): string {
  const d = new Date(atMs)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

function randomHex(chars: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(chars / 2)))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, chars)
}

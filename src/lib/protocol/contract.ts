/* Names from contract/registry.yaml, in TypeScript.
 *
 * There is no generator in this repository — the box has one — so this file is
 * written by hand and checked instead: tests/registry-contract.test.ts reads
 * contract/registry.yaml and fails when anything here has stopped matching it,
 * and scripts/check-contract-drift.mjs compares this repository's copy of the
 * registry against the box's. That is the same shape as the vendored
 * components' digests, and it is here for the same reason: the registry exists
 * because three separate authorisation namespaces once grew up in this
 * codebase, and a table nothing checks becomes the fourth.
 *
 * Add nothing here that is not in the registry.
 */

/**
 * An object and a verb: `<object>.<read|write|run|hold|request>`. read and
 * write are a phone's; run, hold and request are an agent's (docs/agents.md
 * in srcfl/ftw).
 */
export const SCOPES = [
  'ftw.live.read',
  'ftw.history.read',
  'ftw.plan.read',
  'ftw.health.read',
  'ftw.assets.read',
  'ftw.events.read',
  'ftw.dispatch.write',
  'ftw.mode.write',
  'ftw.members.read',
  'ftw.members.write',
  'ftw.logs.read',
  'ftw.config.read',
  'ftw.diag.run',
  'ftw.setup.write',
  'ftw.dispatch.hold',
  'ftw.goals.request',
  'ftw.update.request',
  'ftw.cars.read',
  'ftw.cars.write',
] as const

export type Scope = (typeof SCOPES)[number]

/** What an assistant or Sourceful support may carry at most. */
const AGENT_SCOPES: readonly string[] = [
  'ftw.live.read',
  'ftw.history.read',
  'ftw.plan.read',
  'ftw.health.read',
  'ftw.events.read',
  'ftw.logs.read',
  'ftw.config.read',
  'ftw.diag.run',
  'ftw.setup.write',
  'ftw.dispatch.hold',
  'ftw.goals.request',
]

/**
 * What each role carries, with the registry's `'*'` expanded.
 *
 * Roles are a projection over scopes, never a replacement for them: the box
 * checks a scope for a named operation and a role for the passthrough's
 * configure tier, and those are two different questions.
 */
export const ROLE_SCOPES: Record<string, readonly string[]> = {
  owner: SCOPES,
  viewer: ['ftw.live.read'],
  watch: ['ftw.live.read', 'ftw.plan.read', 'ftw.events.read', 'ftw.dispatch.write'],
  // Agents: grants an owner gives to an assistant, to Sourceful support or to
  // the release check. The most a grant of each kind may carry; each grant
  // names a subset, and the box enforces it.
  agent: AGENT_SCOPES,
  support: AGENT_SCOPES,
  release: ['ftw.health.read'],
}

/** The label the registry gives each role. The app owns no other wording. */
export const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  viewer: 'Viewer',
  watch: 'Watch',
  agent: 'Assistant',
  support: 'Sourceful support',
  release: 'Release check',
}

/** Whether a role carries a scope. An unknown role carries nothing. */
export function roleHasScope(role: string, scope: string): boolean {
  return (ROLE_SCOPES[role] ?? []).includes(scope)
}

/** The scope the box checks for OP_SET_MODE. */
export const SCOPE_MODE_WRITE: Scope = 'ftw.mode.write'

/** The scope the box checks for the car list's ops: car.add, car.update, car.remove. */
export const SCOPE_CARS_WRITE: Scope = 'ftw.cars.write'

/** The scope the box checks for OP_SITE_TIME_ZONE_PROPOSE. */
export const SCOPE_SETUP_WRITE: Scope = 'ftw.setup.write'

/** The capability a box offers when its optimizer accepts dispatch. */
export const CAP_PLAN_DISPATCH = 'plan.dispatch'

/** The box can run the FTW Cloud uplink, and so take an owner's Cloud grant. */
export const CAP_CLOUD_LINK = 'cloud.link'

/** The box accepts its own session through FTW Cloud. */
export const CAP_CLOUD_TUN = 'cloud.tun'

/**
 * The registry's `cloud_scopes`: what an owner's grant names when FTW Cloud
 * is on. Every way in sends the whole list; no screen offers fewer.
 */
export const CLOUD_SCOPES: readonly Scope[] = [
  'ftw.live.read',
  'ftw.history.read',
  'ftw.plan.read',
  'ftw.health.read',
  'ftw.events.read',
]

/** The capability a box offers when a charger is among its resources. */
export const CAP_DER_EV = 'der.ev'

/** The box keeps cars apart from chargers and answers the car ops (docs/cars.md in srcfl/ftw). */
export const CAP_DER_CAR = 'der.car'

/** The box's own API over the session. Absent hides every view that needs it. */
export const CAP_API_PASSTHROUGH = 'api.passthrough'

/** The box accepts assistant access grants. */
export const CAP_ACCESS_AGENTS = 'access.agents'

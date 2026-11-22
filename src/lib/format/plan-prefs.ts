/* Household planner prefs, in the box's own words.
 *
 * Planning styles and fine-tuning edit safety_k. forecast_trust is the enum
 * an older box still answers with. mapped_mode is the box's mapping of battery_export onto a
 * planner mode — this file never derives one from the other.
 */

export const SAFETY_K_MIN = 0
export const SAFETY_K_MAX = 2
export const SAFETY_K_STEP = 0.05
export const SAFETY_K_DEFAULT = 0.3

/** Same names, values and help as Core's web/plan-prefs.js. `brief` is the
 *  help in one line, under the iPhone's style scale. */
export const PLAN_STYLES = [
  { key: 'very_careful', name: 'Very careful', k: 1, brief: 'Plans for a poor day.',
    text: 'Plans for a poor day: much less sun and more use than forecast. Keeps the most in the battery.' },
  { key: 'careful', name: 'Careful', k: 0.6, brief: 'Plans for less sun.',
    text: 'Plans for less sun and more use than forecast.' },
  { key: 'balanced', name: 'Balanced', k: 0.3, brief: 'Plans with a little margin.',
    text: 'Plans for a little less sun and a little more use than forecast. A good start for most homes.' },
  { key: 'bold', name: 'Bold', k: 0.15, brief: 'Plans close to the forecast.',
    text: 'Plans close to the forecast.' },
  { key: 'very_bold', name: 'Very bold', k: 0, brief: 'Plans on the forecast as it is.',
    text: 'Plans on the forecast as it is. Earns the most when it is right and costs more when it is wrong.' },
] as const

export function styleForK(k: number) {
  const n = clampSafetyK(k)
  let style: (typeof PLAN_STYLES)[number] = PLAN_STYLES[0]
  for (const candidate of PLAN_STYLES) {
    if (Math.abs(candidate.k - n) < Math.abs(style.k - n)) style = candidate
  }
  return { style, exact: Math.abs(style.k - n) < 0.001 }
}

export interface PlannerPrefsChange {
  safety_k?: number
  battery_export?: BatteryExport
}

/** What "Use the plan" sends when the prefs read fails or names nothing usable. */
export const PLANNER_FALLBACK_MODE = 'planner_passive_arbitrage'

export type BatteryExport = 'unknown' | 'not_allowed' | 'allowed'
export type ForecastTrust = 'cautious' | 'balanced' | 'bold'

export interface PlannerPrefsWire {
  forecast_trust?: unknown
  battery_export?: unknown
  safety_k?: unknown
  mapped_k?: unknown
  mapped_mode?: unknown
}

export interface PlannerPrefs {
  forecastTrust: ForecastTrust
  batteryExport: BatteryExport
  safetyK: number
  /** The box's mapped_mode, or the passive fallback when the field is unusable. */
  mappedMode: string
}

export function clampSafetyK(v: number): number {
  if (!Number.isFinite(v)) return SAFETY_K_DEFAULT
  if (v < SAFETY_K_MIN) return SAFETY_K_MIN
  if (v > SAFETY_K_MAX) return SAFETY_K_MAX
  return v
}

export function trustFromSafetyK(k: number): ForecastTrust {
  const n = clampSafetyK(k)
  if (n <= 0.25) return 'bold'
  if (n < 1.5) return 'balanced'
  return 'cautious'
}

function safetyKFromTrust(trust: ForecastTrust): number {
  if (trust === 'cautious') return 2
  if (trust === 'bold') return 0
  return SAFETY_K_DEFAULT
}

function asTrust(v: unknown): ForecastTrust {
  return v === 'cautious' || v === 'balanced' || v === 'bold' ? v : 'balanced'
}

function asExport(v: unknown): BatteryExport {
  return v === 'allowed' || v === 'not_allowed' || v === 'unknown' ? v : 'unknown'
}

/**
 * The planner mode "Use the plan" will ask for.
 *
 * A string that starts with `planner_` is the box's answer. Anything else —
 * a failed read, a missing field — is the mode that never sells from the battery.
 */
export function mappedPlannerMode(wire: { mapped_mode?: unknown } | null | undefined): string {
  const mapped = wire?.mapped_mode
  return typeof mapped === 'string' && mapped.startsWith('planner_') ? mapped : PLANNER_FALLBACK_MODE
}

function finiteK(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export function prefsFromWire(wire: PlannerPrefsWire | null | undefined): PlannerPrefs {
  const trust = asTrust(wire?.forecast_trust)
  const safetyK = clampSafetyK(
    finiteK(wire?.safety_k) ?? finiteK(wire?.mapped_k) ?? safetyKFromTrust(trust)
  )
  return {
    forecastTrust: trustFromSafetyK(safetyK),
    batteryExport: asExport(wire?.battery_export),
    safetyK,
    mappedMode: mappedPlannerMode(wire),
  }
}

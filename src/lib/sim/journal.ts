/* The simulated box's control journal: GET /api/control/journal, one morning.
 *
 * From 02:05 to 02:35 FTW asks the battery for 5 kW of charge, but the
 * inverter holds grid import at about 4.3 kW, a limit Core has seen before.
 * The box restarts at 05:52 and holds dispatch for 3 s until its meter reads
 * again. From 06:14 to 06:29 FTW asks the battery for 4.2 kW of charge and it
 * takes 1.2 kW, so a quarter falls behind the plan and the box sends a notice.
 * From 07:05 the battery reports that it can give only 3.2 kW of a 5 kW
 * discharge, and at 07:20 it goes on standby for three minutes. At 08:02 the
 * charger goes quiet for seven minutes. The two limits are info, so they
 * need no look; standby is a warning. The morning is today's once it has
 * passed, else yesterday's.
 */

const power = (min: number, max: number, mean: number, n: number) => ({ min, max, mean, n })

export function simulatedJournal(nowMs: number, query: Record<string, string>, battery: string, charger: string): unknown {
  const day = new Date(nowMs)
  const at = (h: number, m: number, s = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, s).getTime()
  if (nowMs < at(8, 30)) day.setDate(day.getDate() - 1)

  const restart = at(5, 52, 10)
  const lowStart = at(6, 14, 5)
  const lowEnd = at(6, 29, 40)
  const quiet = at(8, 2, 30)
  const back = at(8, 9, 10)
  const nightStart = at(2, 5)
  const nightEnd = at(2, 35)
  const coldStart = at(7, 5)
  const standby = at(7, 20)
  const awake = at(7, 23, 10)
  // The first of the 14 nights Core saw the inverter hold grid import.
  const firstSeen = new Date(day.getFullYear(), day.getMonth(), day.getDate() - 14, 2, 10).getTime()

  const batteryRow = (actual: number, atMs: number) => ({
    driver: battery, kind: 'battery', mode: 'planner_arbitrage', status: 'not_following', reason: 'power_below_target', severity: 'warning',
    evidence: 'measured', readings_fresh: true, requested_w: 4200, sent_w: 4200, readback_w: 4200, actual_w: actual, battery_soc: 0.41,
    command_at_ms: atMs - 4_000, observed_at_ms: atMs - 1_000, site_confirmation: 'no_clear_change',
  })
  // Core's battery row while it explains a shortfall (FTW api_control_capability.go).
  const limitRow = (extra: Record<string, unknown>) => ({
    driver: battery, kind: 'battery', mode: 'planner_arbitrage', evidence: 'measured', readings_fresh: true, site_confirmation: 'no_clear_change', ...extra,
  })
  const gridLimit = (actual: number, atMs: number) => limitRow({
    status: 'limited', reason: 'learned_limit', severity: 'info', requested_w: 5000, sent_w: 5000, readback_w: 5000, actual_w: actual, battery_soc: 0.22,
    command_at_ms: atMs - 4_000, observed_at_ms: atMs - 1_000, limit_source: 'learned', limit_kind: 'grid_import', limit_w: 4316,
    limit_room_w: actual, limit_seen: 14, limit_since_ms: firstSeen,
  })
  const batteryLimit = (actual: number, atMs: number) => limitRow({
    status: 'limited', reason: 'battery_limit', severity: 'info', requested_w: -5000, sent_w: -5000, readback_w: -5000, actual_w: actual, battery_soc: 0.64,
    command_at_ms: atMs - 4_000, observed_at_ms: atMs - 1_000, limit_source: 'device', limit_kind: 'battery_reported', limit_w: 3200,
  })
  const standbyRow = (atMs: number) => limitRow({
    status: 'not_following', reason: 'device_standby', severity: 'warning', requested_w: -2800, sent_w: -2800, readback_w: -2800, actual_w: 0, battery_soc: 0.6,
    command_at_ms: atMs - 4_000, observed_at_ms: atMs - 1_000,
  })
  const quietDetail = { status: 'offline', consecutive_errors: 40, last_success_ms: quiet - 30_000, last_error: 'no answer from the charger' }
  const span = (id: number, subject: string, kind: string, status: string, severity: string, from: number, to: number | null, extra: Record<string, unknown> = {}) => ({
    id, subject, kind, status, severity, mode: 'planner_arbitrage', start_ms: from, end_ms: to, updated_ms: to ?? nowMs,
    duration_s: ((to ?? nowMs) - from) / 1000, samples: Math.max(1, Math.round(((to ?? nowMs) - from) / 5_000)), requested_w: null, actual_w: null, ...extra,
  })

  const since = Number(query['since'] ?? nowMs - 86_400_000)
  const until = Number(query['until'] ?? nowMs)
  const spans = [
    span(14, `battery:${battery}`, 'battery', 'following', 'info', awake, null, { driver: battery, reason: 'plan', requested_w: power(-1800, 2400, 300, 400), actual_w: power(-1790, 2390, 296, 400) }),
    span(13, `battery:${battery}`, 'battery', 'not_following', 'warning', standby, awake, {
      driver: battery, reason: 'device_standby', requested_w: power(-2800, -2800, -2800, 38), actual_w: power(0, 0, 0, 38),
      first: standbyRow(standby), last: standbyRow(awake),
    }),
    span(12, `battery:${battery}`, 'battery', 'limited', 'info', coldStart, standby, {
      driver: battery, reason: 'battery_limit', requested_w: power(-5000, -5000, -5000, 180), actual_w: power(-3210, -3120, -3150, 180),
      first: batteryLimit(-3160, coldStart), last: batteryLimit(-3140, standby),
    }),
    span(10, `battery:${battery}`, 'battery', 'following', 'info', lowEnd, coldStart, { driver: battery, reason: 'plan', requested_w: power(-1800, 2400, 300, 424), actual_w: power(-1790, 2390, 296, 424) }),
    span(9, `source:${charger}`, 'source', 'offline', 'warning', quiet, back, { driver: charger, reason: 'telemetry_stale', first: quietDetail, last: quietDetail }),
    // The charger's control row says the same in the same minutes.
    span(8, `ev:${charger}`, 'ev', 'no_contact', 'warning', quiet, back, { driver: charger, reason: 'telemetry_stale' }),
    span(7, 'slot:battery', 'slot', 'under_delivered', 'warning', at(6, 15), at(6, 30), {
      requested_w: power(4200, 4200, 4200, 1), actual_w: power(1260, 1260, 1260, 1), first: { planned_wh: 1050, actual_wh: 315, ratio: 0.3, replans: 0 },
    }),
    span(6, `battery:${battery}`, 'battery', 'not_following', 'warning', lowStart, lowEnd, {
      driver: battery, reason: 'power_below_target', requested_w: power(4200, 4200, 4200, 187), actual_w: power(1090, 1350, 1200, 187),
      first: batteryRow(1240, lowStart), last: batteryRow(1160, lowEnd),
    }),
    span(2, `battery:${battery}`, 'battery', 'not_controlled', 'warning', restart, restart + 3_000, { driver: battery, reason: 'site_meter_stale' }),
    span(1, 'site:dispatch', 'dispatch', 'blocked', 'warning', restart, restart + 3_000, { reason: 'site_meter_stale' }),
    span(11, `battery:${battery}`, 'battery', 'limited', 'info', nightStart, nightEnd, {
      driver: battery, reason: 'learned_limit', requested_w: power(5000, 5000, 5000, 360), actual_w: power(3540, 3680, 3610, 360),
      first: gridLimit(3600, nightStart), last: gridLimit(3610, nightEnd),
    }),
  ].filter((s) => s.start_ms <= until && (s.end_ms ?? nowMs) >= since && (query['severity'] !== 'warning' || s.severity !== 'info'))

  const noticeAt = lowStart + 600_000
  return {
    since_ms: since,
    until_ms: until,
    spans,
    more: false,
    notifications: noticeAt >= since && noticeAt <= until
      ? [{ id: 31, ts_ms: noticeAt, event_type: 'control.not_following', driver: battery, title: `${battery} is not following FTW`, body: 'Asked for 4.2 kW charge for 10 minutes; it delivers 1.2 kW.', priority: 4, status: 'sent' }]
      : [],
    notifications_more: false,
  }
}

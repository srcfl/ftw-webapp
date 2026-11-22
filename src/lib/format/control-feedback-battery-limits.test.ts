import { describe, expect, it } from 'vitest'
import { controlNumbers, controlStatus, type ControlFeedback } from './control-feedback.js'

// Core's verdicts for a battery that gives less than ordered because that is
// what it can do now (FTW go/internal/api/api_control_capability.go). The
// expected words are the box's own, from FTW web/control-feedback-battery-limits.test.mjs.
const row = (extra: Record<string, unknown>) => ({
  driver: 'sungrow', kind: 'battery', mode: 'planner_arbitrage', status: 'limited', severity: 'info',
  evidence: 'measured', readings_fresh: true, sent_w: 5000, requested_w: 5000, actual_w: 3600, ...extra,
}) as ControlFeedback
const nov8 = new Date(2026, 10, 8, 2).getTime()

describe('learned_limit', () => {
  it('says what holds the battery and since when, in a calm tone', () => {
    const shown = controlStatus(row({ reason: 'learned_limit', limit_source: 'learned', limit_kind: 'grid_import',
      limit_w: 4316, limit_room_w: 3610, limit_seen: 14, limit_since_ms: nov8 }))
    expect(shown.title).toBe('At its usual limit')
    expect(shown.text).toBe('The inverter takes at most 4.3 kW from the grid, which leaves 3.6 kW for the battery. FTW has seen this 14 times since 8 Nov.')
    expect(shown.next).toBe('')
    expect(shown.tone).toBe('neutral')
  })

  it('names the earlier limit when a new one replaced it', () => {
    const shown = controlStatus(row({ reason: 'learned_limit', limit_kind: 'grid_import', limit_w: 3100,
      limit_seen: 3, limit_since_ms: new Date(2026, 10, 22, 2).getTime(), limit_earlier_w: 4316 }))
    expect(shown.text).toBe('The inverter takes at most 3.1 kW from the grid. FTW has seen this 3 times since 22 Nov. Earlier it was 4.3 kW.')
  })

  it('gives a current limit in amps, with the watts they make now when Core knows them', () => {
    const discharge = { sent_w: -5000, requested_w: -5000, actual_w: -4190, reason: 'learned_limit', limit_kind: 'battery_current',
      limit_a: 22.4, limit_w: 4189, limit_seen: 5, limit_since_ms: nov8 }
    expect(controlStatus(row(discharge)).text).toBe('The battery gives at most 22 A (4.2 kW now). FTW has seen this 5 times since 8 Nov.')
    expect(controlStatus(row({ ...discharge, limit_w: null })).text).toBe('The battery gives at most 22 A. FTW has seen this 5 times since 8 Nov.')
    expect(controlStatus(row({ ...discharge, limit_w: undefined })).text).toBe('The battery gives at most 22 A. FTW has seen this 5 times since 8 Nov.')
  })

  it('words a battery power and a grid export limit', () => {
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'battery_power', limit_w: 4200 })).text).toBe('The battery takes at most 4.2 kW.')
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'grid_export', limit_w: 3000, sent_w: -5000 })).text)
      .toBe('The inverter sends at most 3.0 kW to the grid.')
  })

  it('says one time, not one times', () => {
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'battery_power', limit_w: 4200, limit_seen: 1, limit_since_ms: nov8 })).text)
      .toBe('The battery takes at most 4.2 kW. FTW has seen this 1 time since 8 Nov.')
  })

  it('leaves out what Core did not send rather than invent it', () => {
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'grid_import', limit_w: null, limit_room_w: null })).text)
      .toBe('The battery is at a limit it has shown before.')
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'grid_import', limit_w: 4316, limit_room_w: null, limit_seen: 14, limit_since_ms: null })).text)
      .toBe('The inverter takes at most 4.3 kW from the grid.')
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'battery_current', limit_a: null, limit_w: 4189, limit_seen: 4 })).text)
      .toBe('The battery is at a limit it has shown before.')
  })
})

describe('battery_limit', () => {
  it('says the battery reports its own limit, in a calm tone', () => {
    const shown = controlStatus(row({ reason: 'battery_limit', limit_source: 'device', limit_kind: 'battery_reported',
      limit_w: 3200, sent_w: -5000, requested_w: -5000, actual_w: -3150 }))
    expect(shown.title).toBe('Limited by the battery')
    expect(shown.text).toBe('The battery reports that it can give at most 3.2 kW now. FTW asked for 5.0 kW discharge.')
    expect(shown.next).toBe('')
    expect(shown.tone).toBe('neutral')
  })

  it('says a reported zero as no power at all, and a missing limit as no number', () => {
    expect(controlStatus(row({ reason: 'battery_limit', limit_w: 0, actual_w: 0 })).text)
      .toBe('The battery reports that it cannot take power now. FTW asked for 5.0 kW charge.')
    expect(controlStatus(row({ reason: 'battery_limit', limit_w: null })).text)
      .toBe('The battery reports a limit below the 5.0 kW charge FTW asked for.')
    expect(controlStatus(row({ reason: 'battery_limit', limit_w: null, sent_w: null })).text)
      .toBe('The battery reports a limit below what FTW asked for.')
  })
})

describe('battery_limit from the inverter', () => {
  // srcfl/ftw#2070: the battery's inverter reports no grid headroom left in
  // the order's direction. limit_w is the headroom it reports.
  it('names the inverter when its grid headroom is gone, in a calm tone', () => {
    const shown = controlStatus(row({ reason: 'battery_limit', limit_source: 'device', limit_kind: 'inverter_import', limit_w: 0 }))
    expect(shown.title).toBe('Limited by the inverter')
    expect(shown.text).toBe('The inverter reports that it can take no more from the grid now. FTW asked for 5.0 kW charge.')
    expect(shown.next).toBe('')
    expect(shown.tone).toBe('neutral')
  })

  it('says how much more it can send, when there is some', () => {
    const discharge = { sent_w: -5000, requested_w: -5000, actual_w: -3150, reason: 'battery_limit', limit_source: 'device', limit_kind: 'inverter_export' }
    expect(controlStatus(row({ ...discharge, limit_w: 0 })).text)
      .toBe('The inverter reports that it can send no more to the grid now. FTW asked for 5.0 kW discharge.')
    expect(controlStatus(row({ ...discharge, limit_w: 60 })).text)
      .toBe('The inverter reports that it can send only 60 W more to the grid now. FTW asked for 5.0 kW discharge.')
  })

  it('says no more when Core sends no headroom, as the box does', () => {
    // Core sets these kinds only when the headroom is about 0, so the verdict
    // itself says none is left; no number is shown.
    for (const limit_w of [null, undefined]) {
      expect(controlStatus(row({ reason: 'battery_limit', limit_kind: 'inverter_import', limit_w })).text)
        .toBe('The inverter reports that it can take no more from the grid now. FTW asked for 5.0 kW charge.')
    }
    expect(controlStatus(row({ reason: 'battery_limit', limit_kind: 'inverter_export', limit_w: null, sent_w: null })).text)
      .toBe('The inverter reports that it can send no more to the grid now. FTW asked for the new target.')
  })

  it('keeps the battery’s words for the battery’s own report', () => {
    expect(controlStatus(row({ reason: 'battery_limit', limit_kind: 'battery_reported', limit_w: 3600 })).title).toBe('Limited by the battery')
    expect(controlStatus(row({ reason: 'learned_limit', limit_kind: 'inverter_import', limit_w: 0 })).title).toBe('At its usual limit')
  })
})

describe('device_standby', () => {
  it('still asks for a look, and says what to do', () => {
    const shown = controlStatus(row({ status: 'not_following', severity: 'warning', reason: 'device_standby', sent_w: -2800, actual_w: 0 }))
    expect(shown.title).toBe('On standby')
    expect(shown.text).toBe('Asked for 2.8 kW discharge, but the battery reports that it is on standby or starting up.')
    expect(shown.next).toBe('It usually starts again by itself. If it stays on standby, check the battery’s app or display.')
    expect(shown.tone).toBe('warning')
  })

  it('does not invent a target it did not send', () => {
    expect(controlStatus(row({ status: 'not_following', severity: 'warning', reason: 'device_standby', sent_w: null })).text)
      .toBe('Asked for the new target, but the battery reports that it is on standby or starting up.')
  })
})

describe('battery limit words', () => {
  const cases: Record<string, unknown>[] = [
    { reason: 'learned_limit' },
    { reason: 'learned_limit', limit_kind: 'grid_import' },
    { reason: 'learned_limit', limit_kind: 'grid_import', limit_w: null, limit_room_w: null, limit_seen: null, limit_since_ms: null, limit_earlier_w: null },
    { reason: 'learned_limit', limit_kind: 'battery_current', limit_seen: 4 },
    { reason: 'learned_limit', limit_kind: 'battery_current', limit_a: null, limit_w: null },
    { reason: 'learned_limit', limit_kind: 'something_new', limit_w: 2000 },
    { reason: 'battery_limit' },
    { reason: 'battery_limit', limit_w: null, sent_w: null, actual_w: null },
    { reason: 'battery_limit', limit_kind: 'inverter_import' },
    { reason: 'battery_limit', limit_kind: 'inverter_export', limit_w: null, sent_w: undefined },
    { reason: 'device_standby', status: 'not_following', severity: 'warning', sent_w: undefined },
    { reason: 'device_standby', status: 'not_following', severity: 'warning', sent_w: null, actual_w: null },
  ]

  it('never show a code or invent a number', () => {
    for (const extra of cases) {
      const shown = controlStatus(row(extra))
      const text = [shown.title, shown.text, shown.next].join(' ')
      expect(text, JSON.stringify(extra)).not.toMatch(/_|undefined|NaN|null|cannot describe|0 W|0\.0 kW|\b(\w+) \1\b/)
    }
  })

  it('never call a battery’s current limit the charger’s', () => {
    const numbers = controlNumbers(row({ reason: 'learned_limit', limit_kind: 'battery_current', limit_a: 22.4, sent_w: -5000 }))
    expect(numbers).toContainEqual(['Battery current limit', '22 A'])
    expect(JSON.stringify(numbers)).not.toMatch(/[Cc]harger/)
  })
})

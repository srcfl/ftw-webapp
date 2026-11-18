// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/svelte'
import { afterEach, expect, it } from 'vitest'
import ControlFeedback from './ControlFeedback.svelte'
afterEach(cleanup)

const row = (extra: Record<string, unknown> = {}) => ({
  driver: 'Sungrow', kind: 'battery', mode: 'planner_arbitrage', on_plan: true, status: 'following', reason: 'power_observed',
  severity: 'info', evidence: 'measured', readings_fresh: true, sent_w: -2250, actual_w: -2249, readback_w: -2250,
  command_at_ms: 1, observed_at_ms: 2, site_confirmation: 'device_response_unconfirmed', ...extra,
})

it('answers first, in words, without tier numbers', () => {
  render(ControlFeedback, { value: [row({ evidence: 'confirmed', confirmed_at_ms: 3 })] })
  expect(screen.getByText('Are we in control?')).toBeTruthy()
  expect(screen.getByRole('heading', { name: /Following FTW/ })).toBeTruthy()
  expect(screen.getByText('Discharging 2.2 kW as planned.')).toBeTruthy()
  expect(screen.getByText(/The grid meter confirmed this at/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/tier/i)
  expect(document.querySelector('details')!.open).toBe(false)
})

it('says what is wrong and what the owner can do', () => {
  render(ControlFeedback, { value: [row({ status: 'not_following', reason: 'no_power_response', severity: 'warning', sent_w: 3000, actual_w: 0 })] })
  expect(screen.getByRole('heading', { name: /Not following/ })).toBeTruthy()
  expect(screen.getByText('Asked for 3.0 kW charge, but it delivers no power.')).toBeTruthy()
  expect(screen.getByText('The battery has not said why. Check its app or display.')).toBeTruthy()
  expect(document.querySelector('.block')!.getAttribute('data-tone')).toBe('warning')
})

it('raises lost control as an alarm and shows nothing old as current', async () => {
  const lost = row({ status: 'no_contact', reason: 'readings_lost', severity: 'alarm', evidence: 'accepted', readings_fresh: false, actual_w: null })
  const view = render(ControlFeedback, { value: [lost] })
  expect(screen.getByRole('heading', { name: /Lost control/ })).toBeTruthy()
  expect(document.querySelector('.block')!.getAttribute('data-tone')).toBe('alarm')
  expect(screen.getByText('No fresh readings')).toBeTruthy()
  await view.rerender({ value: [row()], live: false })
  expect(screen.getByRole('heading', { name: /Status not current/ })).toBeTruthy()
  expect(screen.queryByText('Discharging 2.2 kW as planned.')).toBeNull()
  expect(screen.getAllByText('Not current').length).toBe(2)
})

it('renders device reasons as text', () => {
  render(ControlFeedback, { value: [row({ driver: '<script>bad</script>', kind: 'device', status: 'not_following', reason: 'device_fault', severity: 'alarm', device_reason: '<img onerror=bad>' })] })
  expect(document.querySelector('script')).toBeNull()
  expect(document.querySelector('img')).toBeNull()
  expect(screen.getByText('The device reports a fault: <img onerror=bad>.')).toBeTruthy()
})

it('keeps an open receipt open while the status changes', async () => {
  const view = render(ControlFeedback, { value: [row()] })
  const receipt = document.querySelector('details')!
  receipt.open = true
  await view.rerender({ value: [row({ status: 'not_following', reason: 'setpoint_changed', severity: 'warning', readback_w: -1500 })] })
  expect(document.querySelector('details')).toBe(receipt)
  expect(receipt.open).toBe(true)
  expect(screen.getByText('The battery reports a target of 1.5 kW discharge, not the 2.3 kW discharge FTW sent.')).toBeTruthy()
})

it('shows numbers and the response curve for experts, and drops them when stale', async () => {
  const evidence = { samples: 3, window_s: 10, unexplained_change_w: 10, device_change_w: -1000, trace: [0, 1, 2].map(i => ({ at_ms: 1000 + i * 5000, device_change_w: -i * 500, adjusted_site_change_w: -i * 500 - 10 })) }
  const view = render(ControlFeedback, { value: [row({ evidence: 'confirmed', site_confirmation: 'confirmed', site_evidence: evidence })] })
  expect(screen.getByRole('img', { name: /Measured changes over 10 seconds/ })).toBeTruthy()
  expect(screen.getByText('10 W more drawn')).toBeTruthy()
  expect(screen.getByText('1.0 kW toward discharge')).toBeTruthy()
  await view.rerender({ value: [row({ evidence: 'confirmed', site_evidence: evidence })], live: false })
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.queryByText('10 W more drawn')).toBeNull()
})

/** Every reason setControlStatus and classifyControlFeedback in Core can leave on a row. */
const CORE_REASONS = [
  'power_observed', 'solar_below_ceiling', 'idle', 'plan', 'manual_hold', 'pv_surplus', 'vehicle_complete', 'vehicle_limit_completion',
  'vehicle_not_requesting', 'vehicle_declined', 'waiting_response', 'no_command', 'not_connected', 'no_plan_budget', 'pv_surplus_pause', 'wake_kick',
  'battery_full', 'battery_nearly_full', 'battery_nearly_empty', 'core_limit', 'fuse_limit', 'fuse_cooldown', 'import_limit', 'charger_limit',
  'load_balancer_limit', 'load_balancer_wait', 'charger_pilot_limit', 'one_phase', 'device_limit', 'offered_current_lower', 'setpoint_changed', 'power_below_target',
  'power_above_target', 'power_wrong_direction', 'no_power_response', 'power_while_idle', 'device_fault', 'telemetry_stale', 'command_failed',
  'command_unconfirmed', 'response_unknown', 'readings_lost', 'default_failed', 'observe_only', 'disabled', 'device_control', 'site_meter_stale',
  'site_phase_currents_stale',
]

it.each(CORE_REASONS)('has words for %s', (reason) => {
  render(ControlFeedback, { value: [row({ kind: 'ev', reason, status: 'limited' })] })
  expect(document.body.textContent).not.toMatch(/cannot describe/)
})

it('names the load balancer only when Core reports it, and asks nothing of the car', () => {
  render(ControlFeedback, { value: [row({ kind: 'ev', driver: 'easee', status: 'limited', reason: 'load_balancer_limit', make: 'Easee', limit_a: 7, requested_a: 16, actual_w: 4800 })] })
  expect(screen.getByRole('heading', { name: /Limited by the charger’s load balancing/ })).toBeTruthy()
  expect(screen.getByText('Easee limits the charger to 7 A (its load balancing). FTW asked for 16 A; the car takes 4.8 kW.')).toBeTruthy()
})

// srcfl/ftw#1948: FTW asked for 12 A, Easee's load balancing allowed 0 A on
// all three phases, and the car did not start for 10–14 minutes.
it('waits calmly while load balancing holds the start, then names it', async () => {
  const hold = { kind: 'ev', driver: 'easee', status: 'waiting', reason: 'load_balancer_wait', make: 'Easee', limit_a: 0, limited_by: 'load_balancer',
    requested_a: 12, offered_a: 12, pilot_a: 0, actual_w: 0, sent_w: 8280 } as const
  const view = render(ControlFeedback, { value: [row(hold)] })
  expect(screen.getByRole('heading', { name: /Waiting for load balancing/ })).toBeTruthy()
  expect(screen.getByText('Easee’s load balancing allows 0 A, too little for the car to start. FTW asked for 12 A.')).toBeTruthy()
  expect(screen.getByText(/can take up to 15 minutes\. FTW reports a problem if the car has not started by then\./)).toBeTruthy()
  await view.rerender({ value: [row({ ...hold, status: 'not_following', reason: 'no_power_response', severity: 'warning' })] })
  expect(screen.getByText('Easee’s load balancing still allows only 0 A. Compare its settings with FTW’s main fuse setting.')).toBeTruthy()
  await view.rerender({ value: [row({ ...hold, status: 'not_following', reason: 'no_power_response', severity: 'warning', pilot_a: 6 })] })
  expect(screen.getByText('The charger has not said why. Check its app or display.')).toBeTruthy()
})

it('says what the pilot shows and that the cause is unknown', () => {
  render(ControlFeedback, { value: [row({ kind: 'ev', driver: 'easee', status: 'limited', reason: 'charger_pilot_limit', pilot_a: 10, dynamic_limit_a: 16, requested_a: 16, actual_w: 6900 })] })
  expect(screen.getByRole('heading', { name: /Limited by the charger/ })).toBeTruthy()
  expect(screen.getByText('The charger signals 10 A to the car. FTW asked for 16 A; measured charging is 6.9 kW. The internal limiting cause is unknown.')).toBeTruthy()
  expect(screen.getByText('Actual pilot current')).toBeTruthy()
  expect(screen.getByText('Dynamic current setting')).toBeTruthy()
})

it('does not claim the car is full when it only stopped charging', () => {
  render(ControlFeedback, { value: [row({ kind: 'ev', status: 'waiting', reason: 'vehicle_declined', actual_w: 0 })] })
  expect(screen.getByRole('heading', { name: /Charging ended at the car/ })).toBeTruthy()
  expect(screen.getByText(/charge percentage and configured limit are unknown/)).toBeTruthy()
  expect(document.body.textContent).not.toMatch(/is full/)
})

it('keeps a car that takes no power as following', () => {
  render(ControlFeedback, { value: [row({ kind: 'ev', status: 'following', reason: 'vehicle_not_requesting', actual_w: 0 })] })
  expect(screen.getByRole('heading', { name: /Car not taking power/ })).toBeTruthy()
  expect(document.querySelector('.block')!.getAttribute('data-tone')).toBe('ok')
})

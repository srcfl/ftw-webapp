// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/svelte'
import { afterEach, expect, it } from 'vitest'
import ControlFeedback from './ControlFeedback.svelte'
afterEach(cleanup)

// A battery that gives what it can now, in the words of the box's own
// dashboard (FTW web/control-feedback.js, srcfl/ftw#2068).
const row = (extra: Record<string, unknown>) => ({
  driver: 'sungrow', kind: 'battery', mode: 'planner_arbitrage', status: 'limited', severity: 'info', evidence: 'measured',
  readings_fresh: true, requested_w: 5000, sent_w: 5000, actual_w: 3600, command_at_ms: 1, observed_at_ms: 2,
  site_confirmation: 'no_clear_change', ...extra,
})
const nov8 = new Date(2026, 10, 8, 2).getTime()
const tone = () => document.querySelector('.block')!.getAttribute('data-tone')
const shown = () => document.body.textContent ?? ''

it('shows a learned limit as calm, with what holds the battery', () => {
  render(ControlFeedback, { value: [row({ reason: 'learned_limit', limit_source: 'learned', limit_kind: 'grid_import',
    limit_w: 4316, limit_room_w: 3610, limit_seen: 14, limit_since_ms: nov8 })] })
  expect(screen.getByRole('heading', { name: /At its usual limit/ })).toBeTruthy()
  expect(screen.getByText('The inverter takes at most 4.3 kW from the grid, which leaves 3.6 kW for the battery. FTW has seen this 14 times since 8 Nov.')).toBeTruthy()
  expect(tone()).toBe('neutral')
  expect(document.querySelector('.next')).toBeNull()
  expect(shown()).not.toMatch(/learned_limit|grid_import|limit_/)
})

it('shows a limit the battery reports as calm', () => {
  render(ControlFeedback, { value: [row({ reason: 'battery_limit', limit_source: 'device', limit_kind: 'battery_reported',
    limit_w: 3200, requested_w: -5000, sent_w: -5000, actual_w: -3150 })] })
  expect(screen.getByRole('heading', { name: /Limited by the battery/ })).toBeTruthy()
  expect(screen.getByText('The battery reports that it can give at most 3.2 kW now. FTW asked for 5.0 kW discharge.')).toBeTruthy()
  expect(tone()).toBe('neutral')
  expect(shown()).not.toMatch(/battery_limit|battery_reported|limit_/)
})

it('names the inverter when its grid headroom is gone', () => {
  render(ControlFeedback, { value: [row({ reason: 'battery_limit', limit_source: 'device', limit_kind: 'inverter_import', limit_w: 0 })] })
  expect(screen.getByRole('heading', { name: /Limited by the inverter/ })).toBeTruthy()
  expect(screen.getByText('The inverter reports that it can take no more from the grid now. FTW asked for 5.0 kW charge.')).toBeTruthy()
  expect(tone()).toBe('neutral')
  expect(shown()).not.toMatch(/inverter_import|battery_limit|limit_/)
})

it('shows standby as a warning with a next step', () => {
  render(ControlFeedback, { value: [row({ status: 'not_following', severity: 'warning', reason: 'device_standby',
    requested_w: -2800, sent_w: -2800, actual_w: 0 })] })
  expect(screen.getByRole('heading', { name: /On standby/ })).toBeTruthy()
  expect(screen.getByText('Asked for 2.8 kW discharge, but the battery reports that it is on standby or starting up.')).toBeTruthy()
  expect(screen.getByText('It usually starts again by itself. If it stays on standby, check the battery’s app or display.')).toBeTruthy()
  expect(tone()).toBe('warning')
  expect(shown()).not.toMatch(/device_standby|not_following/)
})

it('shows no invented number when Core sends none', () => {
  render(ControlFeedback, { value: [row({ reason: 'learned_limit', limit_kind: 'battery_current', limit_a: null, limit_w: null,
    limit_seen: null, limit_since_ms: null, limit_earlier_w: null })] })
  expect(screen.getByText('The battery is at a limit it has shown before.')).toBeTruthy()
  expect(shown()).not.toMatch(/undefined|NaN|null|Battery current limit/)
})

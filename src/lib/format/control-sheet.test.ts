import { describe, it, expect } from 'vitest'
import { inControl, modeLabel, readingsWords } from './control-sheet'

const T = Date.UTC(2026, 10, 22, 10, 0, 0)
const src = (name: string, kind: string, state: 'live' | 'stale' | 'down') => ({ name, kind, state })

describe('the answer from the stream alone', () => {
  const base = { streaming: true, lastKnownMs: T, dispatchBlockedBy: [] as string[], sources: new Map(), zone: 'UTC' }

  it('is yes while frames arrive and nothing blocks', () => {
    expect(inControl(base)).toEqual({ tone: 'ok', title: 'Yes, FTW is in control', detail: 'Nothing blocks it, and every device reports.' })
  })

  it('is grey and dated from a cache', () => {
    expect(inControl({ ...base, streaming: false })).toEqual({ tone: 'stale', title: 'Not live right now', detail: 'Last known 10:00.' })
    expect(inControl({ ...base, streaming: false, lastKnownMs: null }).detail).toBe('Waiting for your box.')
  })

  it('says a blocked dispatch, then a device that went quiet, by its kind', () => {
    expect(inControl({ ...base, dispatchBlockedBy: ['meter'] }).title).toBe('FTW is not in control right now')
    const one = inControl({ ...base, sources: new Map([['m', src('sungrow', 'meter', 'down')], ['e', src('easee', 'ev', 'live')]]) })
    expect(one).toEqual({ tone: 'warning', title: 'The meter is not reporting', detail: 'sungrow' })
    const two = inControl({ ...base, sources: new Map([['b', src('pixii', 'battery', 'stale')], ['a', src('easee', 'ev', 'down')]]) })
    expect(two).toEqual({ tone: 'warning', title: '2 devices are not reporting', detail: 'easee' })
  })
})

describe('how the readings reach this phone', () => {
  const at = { transport: 'tunnel' as const, phase: 'streaming' as const, waitMs: 0, noCarrier: false, lastReadingMs: T, zone: 'UTC' }

  it('names the carrier one tap away', () => {
    expect(readingsWords({ ...at, carrier: 'tunnel', srcState: 'live' })).toBe('Live, encrypted via FTW Cloud')
    expect(readingsWords({ ...at, carrier: 'tunnel', srcState: 'lagging' })).toBe('Encrypted via FTW Cloud · readings')
    expect(readingsWords({ ...at, carrier: 'tunnel', srcState: 'down' })).toBe('Encrypted via FTW Cloud · a device stopped responding')
    expect(readingsWords({ ...at, carrier: 'webrtc', srcState: 'live' })).toBe('Live at home')
  })

  it('says it is reaching while it is, and when the wait ran out, the last reading', () => {
    const cached = { ...at, carrier: 'cache' as const, srcState: 'stale' as const, phase: 'handshaking' as const }
    expect(readingsWords({ ...cached, waitMs: 3_000 })).toBe('Securing link via FTW Cloud')
    expect(readingsWords({ ...cached, waitMs: 25_000 })).toBe("Can't reach your box · last reading 10:00")
    expect(readingsWords({ ...cached, noCarrier: true })).toBe("Can't reach your box")
    expect(readingsWords({ ...cached, phase: 'terminated' })).toBe('Access ended')
    expect(readingsWords({ ...cached, phase: 'booting' })).toBe('Your box is starting')
  })

  it('says FTW is busy while a full home turns this phone away, however long', () => {
    const turnedAway = { ...at, carrier: 'none' as const, srcState: 'stale' as const, phase: 'failed' as const, busy: true }
    expect(readingsWords({ ...turnedAway, waitMs: 3_000 })).toBe('FTW is busy')
    expect(readingsWords({ ...turnedAway, waitMs: 60_000 })).toBe('FTW is busy')
    expect(readingsWords({ ...turnedAway, carrier: 'tunnel', srcState: 'live' })).toBe('Live, encrypted via FTW Cloud')
  })
})

describe("the mode's name", () => {
  it('is the plan and its style, or a manual mode by the phone’s name', () => {
    expect(modeLabel('planner_passive_arbitrage', 'Passive arbitrage', 0.3)).toBe('Plan · Balanced')
    expect(modeLabel('planner_arbitrage', 'Arbitrage', null)).toBe('Plan, selling too')
    expect(modeLabel('idle', 'Idle', 0.3)).toBe('Stop batteries')
    expect(modeLabel('something_new', 'Something new', null)).toBe('Something new')
    expect(modeLabel(null, null, null)).toBeNull()
  })
})

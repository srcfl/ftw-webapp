/* The words around a node's timeline, ported from the iPhone's
 * NodeLiveTests (ftw-app, FTWKitTests). */

import { describe, expect, it } from 'vitest'
import { ZoneClock } from './zone-clock'
import {
  deviceName,
  gridCost,
  homeShares,
  liveRuns,
  nodeFooter,
  nodeFreshness,
  readPeriod,
  solarOutlook,
  solarShare,
  type NodeFreshness,
} from './node-live'
import type { Forecast } from './plan-entry'

const utc = new ZoneClock('UTC')

describe('the footer', () => {
  /* One status line per screen: the title's speaks for the home, and the
   * footer names the device and gives this node's age only when the title
   * does not already give one. A clock time, never a count of seconds. */
  it('names the device and gives the age only when this node alone is not live', () => {
    const live: NodeFreshness = { carrier: 'tunnel', srcState: 'live', ageMs: 400, sourceName: 'sungrow' }
    const opts = { periodMs: 1_000, titleSaysAge: false, nowMs: 50_000_000, clock: utc }
    expect(nodeFooter('battery', live, opts)).toBe('ENCRYPTED VIA FTW CLOUD · SUNGROW · READS EVERY 1 S')
    expect(nodeFooter('home', live, opts)).toBe('ENCRYPTED VIA FTW CLOUD · CALCULATED · READS EVERY 1 S')
    // 13:53:20 less five minutes, while the rest of the home is live.
    const old: NodeFreshness = { carrier: 'tunnel', srcState: 'stale', ageMs: 300_000, sourceName: 'sungrow' }
    const alone = nodeFooter('battery', old, opts)
    expect(alone).toBe('○ AS OF 13:48 · ENCRYPTED VIA FTW CLOUD · SUNGROW')
    expect(alone).not.toMatch(/ s\b|●/)
    // The whole home quiet: the title says so, the footer does not.
    expect(nodeFooter('battery', { ...old, carrier: 'cache' }, { ...opts, periodMs: null, titleSaysAge: true })).toBe('SAVED ON THIS PHONE · SUNGROW')
    const never: NodeFreshness = { carrier: 'tunnel', srcState: 'never', ageMs: null, sourceName: null }
    expect(nodeFooter('solar', never, { ...opts, periodMs: null, nowMs: 0 })).toBe('○ NO READING YET · ENCRYPTED VIA FTW CLOUD')
  })

  it('changes only its first word when the path changes', () => {
    const f: NodeFreshness = { carrier: 'tunnel', srcState: 'live', ageMs: 400, sourceName: 'sungrow_sh10' }
    const footer = (carrier: NodeFreshness['carrier'], periodMs: number | null) =>
      nodeFooter('battery', { ...f, carrier }, { periodMs, titleSaysAge: false, nowMs: 0, clock: utc })
    const tunnel = footer('tunnel', 1_000)
    const cloud = footer('cloud', 1_000)
    expect(tunnel).toBe('ENCRYPTED VIA FTW CLOUD · SUNGROW SH10 · READS EVERY 1 S')
    expect(cloud).toBe('VIA FTW CLOUD · SUNGROW SH10 · READS EVERY 1 S')
    expect(tunnel.split('·').slice(1)).toEqual(cloud.split('·').slice(1))
    expect(footer('tunnel', 5_200)).toBe('ENCRYPTED VIA FTW CLOUD · SUNGROW SH10 · READS EVERY 5 S')
    // Off the disk the title gives the age, and no cadence is worth naming.
    expect(nodeFooter('battery', { ...f, carrier: 'cache' }, { periodMs: 1_000, titleSaysAge: true, nowMs: 0, clock: utc }))
      .toBe('SAVED ON THIS PHONE · SUNGROW SH10')
  })

  it('reads the device as a name', () => {
    expect(deviceName('sungrow')).toBe('SUNGROW')
    expect(deviceName('sungrow_sh10-rt')).toBe('SUNGROW SH10 RT')
    expect(deviceName('')).toBeNull()
    expect(deviceName(null)).toBeNull()
  })
})

describe('a node’s freshness', () => {
  const session = {
    fields: new Map([[2, 1_000], [3, 500]]),
    dict: { '2': { srcId: 'inv' }, '3': {} } as never,
    sources: new Map([['inv', { kind: 'inverter', name: 'sungrow', lastOkMs: 9_000, staleAfterMs: 5_000, state: 'live' as const }]]),
    uptimeMs: 10_000,
  }

  it('reads its own source, and the home’s when the box computes the field', () => {
    const base = { session, carrier: 'tunnel' as const, streamQuietMs: 0, shelfMs: null, fallback: 'lagging' as const }
    expect(nodeFreshness({ ...base, fid: 2 })).toEqual({ carrier: 'tunnel', srcState: 'live', ageMs: 1_000, sourceName: 'sungrow' })
    expect(nodeFreshness({ ...base, fid: 3 }).srcState).toBe('lagging')
    expect(nodeFreshness({ ...base, fid: 9 }).srcState).toBe('never')
  })

  it('is never live off the disk or once the stream goes quiet', () => {
    const base = { session, fid: 2, carrier: 'tunnel' as const, fallback: 'live' as const }
    const quiet = nodeFreshness({ ...base, streamQuietMs: 4_000, shelfMs: null })
    expect([quiet.srcState, quiet.ageMs]).toEqual(['lagging', 5_000])
    const shelf = nodeFreshness({ ...base, carrier: 'cache', streamQuietMs: 0, shelfMs: 60_000 })
    expect([shelf.srcState, shelf.ageMs]).toEqual(['stale', 61_000])
  })
})

describe('the live trace', () => {
  it('reads the device’s period from its changes, not its repeats', () => {
    const every5 = Array.from({ length: 30 }, (_, i) => ({ t: i * 1_000, v: Math.floor(i / 5) * 10 }))
    expect(readPeriod(every5)).toBe(5_000)
    expect(readPeriod([{ t: 0, v: 1 }, { t: 1_000, v: 1 }])).toBeNull()
  })

  it('joins silences up to the gap and breaks at a longer one', () => {
    const runs = liveRuns([{ t: 0, v: 1 }, { t: 3_000, v: 2 }, { t: 20_000, v: 3 }, { t: 21_000, v: 4 }], 3_500)
    expect(runs.map((r) => r.map((s) => s.t))).toEqual([[0, 3_000], [20_000, 21_000]])
  })
})

describe('the hero’s second fact', () => {
  it('says what the grid costs an hour, what the sun makes of its forecast, and where the home’s power comes from', () => {
    // 1.5 kW at 196 öre/kWh: 2.94 kr an hour.
    expect(gridCost(1_500, 196, 'SEK')).toBe('≈ 2.94 kr/h')
    expect(gridCost(-1_000, 80, 'SEK')).toBe('earns ≈ 0.80 kr/h')
    expect(gridCost(10, 80, 'SEK')).toBeNull()
    expect(gridCost(1_000, 20, 'EUR')).toBe('≈ 0.20 €/h')
    expect(solarShare(2_460, 3_000)).toBe('82 % of forecast')
    expect(solarShare(50, 60)).toBeNull()
    expect(homeShares(-2_000, -1_000, 1_000)).toEqual({ sun: 0.5, battery: 0.25, grid: 0.25 })
    // Charging the battery and selling take nothing from the home's share.
    expect(homeShares(-4_000, 1_000, -2_000)?.sun).toBe(1)
  })

  /* The sun's second fact is never empty while the box has a forecast:
   * what the rest of today should bring while it shines, and when it comes
   * back while it is down. */
  it('says what the rest of today brings or when the sun rises', () => {
    // Quarters from 00:00 UTC on 2 January 2026: dark until 07:45, then
    // 2 kW until 15:00, dark again, and up at 07:45 the next day.
    const day0 = 1_767_312_000_000
    const q = 900_000
    const slots: Forecast[] = Array.from({ length: 4 * 36 }, (_, i) => {
      const hour = (i % 96) / 4
      return { startMs: day0 + i * q, durationMs: q, pvW: hour >= 7.75 && hour < 15 ? 2_000 : 0, loadW: 500, priceMinor: null, levelPct: null }
    })
    const midnight = day0 + 24 * 3_600_000
    const at = (h: number) => day0 + h * 3_600_000
    expect(solarOutlook(slots, at(5), utc, midnight)).toBe('sun from about 07:45')
    // At noon, 2 kW for three more hours.
    expect(solarOutlook(slots, at(12), utc, midnight)).toBe('6.0 kWh expected')
    // In the evening the next rise is tomorrow's.
    expect(solarOutlook(slots, at(20), utc, midnight)).toBe('sun from about 07:45')
    // Nearly gone: the last quarter's 25 Wh is not worth a line.
    expect(solarOutlook(slots, at(14.99), utc, midnight)).toBe('sun from about 07:45')
    expect(solarOutlook([], day0, utc, midnight)).toBeNull()
    // A plan made this minute starts a few seconds after the minute.
    const late = slots.map((s) => ({ ...s, startMs: s.startMs + 20_000 }))
    expect(solarOutlook(late, at(12), utc, midnight)).toMatch(/kWh expected$/)
    // One that starts hours from now says nothing of the sun now.
    expect(solarOutlook(slots.slice(60), at(5), utc, midnight)).toBeNull()
  })
})

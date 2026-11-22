import { describe, it, expect, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { SiteStore } from './site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { OP_LOADPOINT_HOLD, OP_SET_MODE } from '$lib/protocol/messages'
import type { ControlFeedback } from '$lib/format/control-feedback.js'
import { FID } from '$lib/format/explanation'
import type { Source } from '$lib/protocol/types'
import {
  makeStatusLine,
  lineText,
  shorterLine,
  statusFacts,
  controlOf,
  clock,
  RECEIPT_SHOWN_MS,
  type Control,
  type Reach,
  type Receipt,
  type SiteView,
} from './status-line'

/* The status line under every tab's title: whether this is now, and who
 * controls the home, in a few mono words that never count seconds. The cases
 * are the iPhone's StatusLineTests, in English. */

/** 10:00 UTC. */
const T = Date.UTC(2026, 10, 22, 10, 0, 0)
const UTC = 'UTC'

function line(reach: Reach, control: Control = { kind: 'ftw' }, receipt: Receipt | null = null, asOf: number | null = null, bootPct: number | null = null) {
  return makeStatusLine({ reach, control, receipt, asOfMs: asOf, zone: UTC, bootPct })
}
const text = (...args: Parameters<typeof line>) => lineText(line(...args))

const battery = { driver: 'pixii', kind: 'battery', status: 'not_following', reason: 'power_wrong_direction', severity: 'warning', evidence: 'none' } as ControlFeedback
const charger = { driver: 'easee', kind: 'ev', status: 'no_contact', reason: 'readings_lost', severity: 'alarm', evidence: 'none' } as ControlFeedback

describe('the status line', () => {
  it('is a lit dot and who controls the home while live', () => {
    const live = line('live')
    expect(live.dot).toBe('lit')
    expect(lineText(live)).toBe('LIVE · FTW IN CONTROL')
    expect(live.opens).toBe('control')
    expect(text('live', { kind: 'you' })).toBe("LIVE · YOU'RE IN CONTROL")
    expect(text('demo')).toBe('DEMO · SIMULATED HOME')
    expect(line('demo').dot).toBe('lit')
  })

  it('is a hollow ring and a clock time when not live, and holds still', () => {
    const cached = line('connecting', { kind: 'ftw' }, null, T + 5 * 60_000 + 40_000)
    expect(cached.dot).toBe('hollow')
    expect(lineText(cached)).toBe('NOT LIVE · AS OF 10:05 · FTW IN CONTROL')
    expect(text('settled', { kind: 'ftw' }, null, T)).toBe('NOT LIVE · AS OF 10:00 · FTW IN CONTROL')
    // Nothing on screen yet: connecting says only that.
    expect(text('connecting')).toBe('CONNECTING…')
    expect(text('settled')).toBe('CONNECTING…')
  })

  it('says when the box is out of reach, and opens what to do', () => {
    // Where the second half says what is wrong, NOT LIVE only makes the line longer.
    expect(text('cantReach', { kind: 'ftw' }, null, T)).not.toContain('NOT LIVE')
    expect(text('offline', { kind: 'ftw' }, null, T)).not.toContain('NOT LIVE')
    expect(text('live')).not.toContain('NOT LIVE')
    // A line too long for its room drops NOT LIVE, which the hollow dot and
    // the clock time still say.
    expect(lineText(shorterLine(line('settled', { kind: 'ftw' }, null, T))!)).toBe('AS OF 10:00 · FTW IN CONTROL')
    expect(shorterLine(line('live'))).toBeNull()
    expect(shorterLine(line('cantReach', { kind: 'ftw' }, null, T))).toBeNull()
    const lost = line('cantReach', { kind: 'ftw' }, null, T)
    expect(lineText(lost)).toBe("AS OF 10:00 · CAN'T REACH THE BOX ›")
    expect(lost.opens).toBe('help')
    expect(text('cantReach')).toBe("CAN'T REACH THE BOX ›")
    expect(text('offline', { kind: 'ftw' }, null, T)).toBe('AS OF 10:00 · PHONE OFFLINE')
    expect(text('busy', { kind: 'ftw' }, null, T)).toBe('AS OF 10:00 · FTW BUSY')
    expect(text('starting', { kind: 'ftw' }, null, null, 45)).toBe('BOX STARTING · 45 %')
    expect(text('ended', { kind: 'ftw' }, 'sent')).toBe('ACCESS ENDED')
  })

  it('says a block or a quiet device in alarm red, the rest in ink', () => {
    const paused = line('live', { kind: 'paused' })
    expect(lineText(paused)).toBe('LIVE · ▲ PAUSED · METER STALE')
    expect(paused.parts.map((p) => p.tone)).toEqual(['ink', 'alarm', 'alarm'])
    expect(paused.dot).toBe('lit')
    expect(text('live', { kind: 'quiet', count: 1 })).toBe('LIVE · ▲ 1 DEVICE QUIET')
    expect(text('settled', { kind: 'quiet', count: 2 }, null, T)).toBe('AS OF 10:00 · ▲ 2 DEVICES QUIET')
    expect(text('settled', { kind: 'paused' }, null, T)).toMatch(/^AS OF 10:00 · ▲/)
  })

  // xorath, 5 Nov 2026: the battery charged while FTW asked it to discharge,
  // the box's page said so, and the app said FTW was in control.
  it('gives the line to a device that does not follow, in any mode', () => {
    const one = line('live', { kind: 'attention', rows: [battery] })
    expect(lineText(one)).toBe('LIVE · ▲ BATTERY · NOT FOLLOWING')
    expect(one.parts.map((p) => p.tone)).toEqual(['ink', 'alarm', 'alarm'])
    expect(one.opens).toBe('control')
    expect(text('live', { kind: 'attention', rows: [charger] })).toBe('LIVE · ▲ CHARGER · LOST CONTROL')
    expect(text('live', { kind: 'attention', rows: [battery, charger] })).toBe('LIVE · ▲ 2 DEVICES NEED A LOOK')
    expect(text('settled', { kind: 'attention', rows: [battery] }, null, T)).toBe('AS OF 10:00 · ▲ BATTERY · NOT FOLLOWING')
    // What is wrong outranks saying the home is simulated.
    expect(text('demo', { kind: 'attention', rows: [battery] })).toBe('DEMO · ▲ BATTERY · NOT FOLLOWING')
  })

  it("shows the box's receipt for a mode change, confirmed in lime and refused in red", () => {
    expect(text('live', { kind: 'ftw' }, 'waiting')).toBe('LIVE · SENDING…')
    expect(text('live', { kind: 'ftw' }, 'sent')).toBe('LIVE · SENT ▸')
    expect(text('live', { kind: 'ftw' }, 'accepted')).toBe('LIVE · SENT ▸ ACCEPTED ▸')
    const done = line('live', { kind: 'ftw' }, 'confirmed')
    expect(lineText(done)).toBe('LIVE · SENT ▸ CONFIRMED')
    expect(done.parts.at(-1)?.tone).toBe('live')
    expect(line('live', { kind: 'ftw' }, 'refused').parts.at(-1)).toMatchObject({ text: '▲ REFUSED', tone: 'alarm' })
    expect(text('demo', { kind: 'ftw' }, 'unconfirmed')).toBe('DEMO · ▲ NOT CONFIRMED')
  })

  it('keeps the parts that stay through a receipt, word and colour', () => {
    const lines = (['sent', 'accepted', 'confirmed'] as const).map((r) => line('demo', { kind: 'ftw' }, r))
    expect(lines.map(lineText)).toEqual(['DEMO · SENT ▸', 'DEMO · SENT ▸ ACCEPTED ▸', 'DEMO · SENT ▸ CONFIRMED'])
    for (const l of lines) expect(l.parts.slice(0, 2)).toEqual(lines[0]!.parts.slice(0, 2))
    expect(lines.every((l) => l.dot === 'lit')).toBe(true)
    expect(line('demo').parts[0]).toEqual(lines[0]!.parts[0])
  })

  it('says a quiet demo with a hollow ring and the clock time', () => {
    const quiet = line('demoQuiet', { kind: 'ftw' }, null, T + 5 * 60_000)
    expect(quiet.dot).toBe('hollow')
    expect(lineText(quiet)).toBe('DEMO · NOT LIVE · AS OF 10:05')
    expect(text('demoQuiet', { kind: 'ftw' }, 'sent', T)).toBe('DEMO · NOT LIVE · AS OF 10:00 · SENT ▸')
  })

  // Fredrik's rule: no ticking seconds. No state writes an age in seconds or
  // minutes, and a clock time moves only by the minute.
  it('never counts seconds', () => {
    const reaches: Reach[] = ['live', 'settled', 'connecting', 'cantReach', 'offline', 'busy', 'starting', 'ended', 'demo', 'demoQuiet']
    const controls: Control[] = [{ kind: 'ftw' }, { kind: 'you' }, { kind: 'paused' }, { kind: 'quiet', count: 1 }, { kind: 'quiet', count: 3 }, { kind: 'unknown' }]
    const receipts: (Receipt | null)[] = [null, 'waiting', 'sent', 'accepted', 'confirmed', 'unconfirmed', 'refused']
    const seen = new Set<string>()
    for (const r of reaches) for (const c of controls) for (const p of receipts) {
      for (let second = 0; second < 60_000; second += 7_000) {
        const t = text(r, c, p, T + second, 12)
        seen.add(t)
        expect(t).not.toMatch(/\d+\s?(s|sek|min)\b/)
        expect(t.toLowerCase()).not.toContain('ago')
      }
    }
    expect(text('settled', { kind: 'ftw' }, null, T)).toBe(text('settled', { kind: 'ftw' }, null, T + 59_000))
    expect(seen.size).toBeGreaterThanOrEqual(40)
  })

  it('reads the clock on the household clock, 24-hour', () => {
    expect(clock(T, 'UTC')).toBe('10:00')
    expect(clock(T, 'Europe/Stockholm')).toBe('11:00')
    expect(clock(Date.UTC(2026, 10, 22, 19, 5), 'UTC')).toBe('19:05')
    // A zone the box cannot name falls back to the phone's, never throws.
    expect(() => clock(T, 'Not/AZone')).not.toThrow()
  })
})

/** A store as the line reads it, live by default. */
function site(over: Omit<Partial<SiteView>, 'session'> & { session?: Partial<SiteView['session']> } = {}): SiteView {
  const { session, ...rest } = over
  return {
    carrier: 'tunnel',
    srcState: 'live',
    connectionWaitMs: 0,
    ageMs: 0,
    lastFrameAtMs: T,
    cachedAtMs: null,
    modeReceipt: null,
    ...rest,
    session: {
      phase: 'streaming',
      fields: new Map([[FID.GRID_W, 500], [FID.MODE, 0]]),
      boot: null,
      dispatchBlockedBy: [],
      sources: new Map(),
      modes: [{ key: 'planner_passive_arbitrage', label: 'Plan', tooltip: '', tier: 'primary' }, { key: 'idle', label: 'Idle', tooltip: '', tier: 'primary' }],
      box: { id: 'box', build: 'v1', tz: 'UTC' },
      heardFromBox: true,
      busy: false,
      ...session,
    },
  }
}
const phone = { demo: false, online: true, noCarrier: false, nowMs: T + 30_000 }
const from = (s: SiteView, p = phone) => lineText(makeStatusLine(statusFacts(s, p)))

describe('the status line against a home', () => {
  it('says live and FTW in control while frames arrive', () => {
    expect(from(site())).toBe('LIVE · FTW IN CONTROL')
    // Readings arriving now outrank an old sentence of help.
    expect(from(site(), { ...phone, noCarrier: true })).toBe('LIVE · FTW IN CONTROL')
  })

  it('says connecting before anything is on screen', () => {
    const before = site({ carrier: 'none', srcState: 'never', session: { phase: 'idle', fields: new Map(), heardFromBox: false } })
    expect(from(before)).toBe('CONNECTING…')
    expect(makeStatusLine(statusFacts(before, phone)).dot).toBe('hollow')
  })

  it('dates a quiet stream by its oldest reading, and holds it while the clock runs', () => {
    const quiet = site({ srcState: 'lagging', ageMs: 30_000 })
    expect(from(quiet)).toBe('NOT LIVE · AS OF 10:00 · FTW IN CONTROL')
    expect(from({ ...quiet, ageMs: 50_000 }, { ...phone, nowMs: T + 50_000 })).toBe('NOT LIVE · AS OF 10:00 · FTW IN CONTROL')
  })

  it('says it cannot reach the box once the wait has run out, or when no carrier exists', () => {
    const cached = { carrier: 'cache' as const, srcState: 'stale' as const, ageMs: 30_000, lastFrameAtMs: null, cachedAtMs: T }
    const waiting = site({ ...cached, connectionWaitMs: 5_000, session: { phase: 'handshaking' } })
    expect(from(waiting)).toBe('NOT LIVE · AS OF 10:00 · FTW IN CONTROL')
    expect(from({ ...waiting, connectionWaitMs: 21_000 })).toBe("AS OF 10:00 · CAN'T REACH THE BOX ›")
    expect(from(waiting, { ...phone, noCarrier: true })).toBe("AS OF 10:00 · CAN'T REACH THE BOX ›")
    expect(from(waiting, { ...phone, noCarrier: true, online: false })).toBe('AS OF 10:00 · PHONE OFFLINE')
  })

  /* The relay closes with 4429 when this home already has as many phones
   * watching as it serves. The phone keeps trying, and the line says why
   * nothing arrives for as long as it lasts, never that the box is gone. */
  it('says FTW is busy while a full relay turns this phone away', () => {
    const cached = { carrier: 'none' as const, srcState: 'stale' as const, ageMs: 30_000, lastFrameAtMs: null, cachedAtMs: T }
    const turnedAway = site({ ...cached, connectionWaitMs: 5_000, session: { phase: 'failed', busy: true } })
    expect(from(turnedAway)).toBe('AS OF 10:00 · FTW BUSY')
    expect(from({ ...turnedAway, connectionWaitMs: 60_000 })).toBe('AS OF 10:00 · FTW BUSY')
    // A carrier up again is the end of it, whatever the flag still says.
    expect(from(site({ session: { busy: true } }))).toBe('LIVE · FTW IN CONTROL')
    // With no carrier to try, the phone is not being turned away.
    expect(from(turnedAway, { ...phone, noCarrier: true })).toBe("AS OF 10:00 · CAN'T REACH THE BOX ›")
  })

  it('says the box is starting, and access ended', () => {
    expect(from(site({ session: { phase: 'booting', boot: { phase: 'vacuum', pct: 40, etaMs: null } } }))).toBe('BOX STARTING · 40 %')
    expect(from(site({ session: { phase: 'terminated' } }))).toBe('ACCESS ENDED')
  })

  it('shows the receipt of a mode change in place of who controls the home', () => {
    expect(from(site({ modeReceipt: 'accepted' }))).toBe('LIVE · SENT ▸ ACCEPTED ▸')
  })

  it('lights the demo while its stream runs and goes hollow when it stops', () => {
    const demo = { ...phone, demo: true }
    expect(from(site(), demo)).toBe('DEMO · SIMULATED HOME')
    const quiet = site({ srcState: 'lagging', ageMs: 30_000 })
    expect(from(quiet, demo)).toBe('DEMO · NOT LIVE · AS OF 10:00')
  })
})

describe('who controls the home', () => {
  const source = (state: Source['state']): Source => ({ kind: 'driver', name: 'x', lastOkMs: 0, staleAfterMs: 5_000, state })

  it('is FTW under a plan mode and you under a manual one', () => {
    expect(controlOf(site(), [])).toEqual({ kind: 'ftw' })
    expect(controlOf(site({ session: { fields: new Map([[FID.MODE, 1]]) } }), [])).toEqual({ kind: 'you' })
  })

  it('puts a blocked dispatch first, then quiet devices, then what the box says', () => {
    expect(controlOf(site({ session: { dispatchBlockedBy: ['meter'] } }), [battery]).kind).toBe('paused')
    const quiet = site({ session: { sources: new Map([['a', source('down')], ['b', source('stale')], ['c', source('live')]]) } })
    expect(controlOf(quiet, [battery])).toEqual({ kind: 'quiet', count: 2 })
    expect(controlOf(site(), [battery])).toEqual({ kind: 'attention', rows: [battery] })
  })

  it('knows nothing before anything was heard', () => {
    expect(controlOf(site({ session: { fields: new Map(), heardFromBox: false } }), [])).toEqual({ kind: 'unknown' })
  })
})

describe("a mode change's receipt, as the store keeps it", () => {
  it('goes sent, accepted, confirmed, then lets the line go', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 6, 15, 10, 0, 0))
    const box = new SimBox({ now: () => Date.now() })
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) await vi.advanceTimersByTimeAsync(20)
    expect(site.modeReceipt).toBeNull()

    // Every step the store took, including those a frame would not show.
    const seen: (Receipt | null)[] = []
    const store = Object.getOwnPropertyDescriptor(SiteStore.prototype, 'modeReceipt')!
    vi.spyOn(SiteStore.prototype, 'modeReceipt', 'set').mockImplementation(function (this: SiteStore, r: Receipt | null) {
      seen.push(r)
      store.set!.call(this, r)
    })
    const done = site.command(OP_SET_MODE, { mode: 'idle' })
    for (let i = 0; i < 100 && site.modeReceipt !== 'confirmed'; i++) {
      box.tick(20)
      await vi.advanceTimersByTimeAsync(20)
    }
    await done
    expect(seen).toEqual(['sent', 'accepted', 'confirmed'])
    await vi.advanceTimersByTimeAsync(RECEIPT_SHOWN_MS)
    expect(site.modeReceipt).toBeNull()

    // Any other command leaves the line alone.
    void site.command(OP_LOADPOINT_HOLD, { id: 'x', clear: true }).catch(() => {})
    expect(site.modeReceipt).toBeNull()
    site.destroy()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })
})

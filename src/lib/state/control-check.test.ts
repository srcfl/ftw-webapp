import { afterEach, describe, expect, it, vi } from 'vitest'
import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
import { FID } from '$lib/format/explanation'
import type { SiteStore } from './site.svelte'
// Loaded up front, as the shell's warm-up does: the check imports it on its first ask.
import './box-api'
import { ControlCheck, CAR_RESPONDS_MS, RESPONDS_MS, STANDS_MS, followUpMs, moved } from './control-check.svelte'

afterEach(() => vi.useRealTimers())

const body = (o: unknown) => ({ status: 200, body: new TextEncoder().encode(JSON.stringify(o)) })
const settled = () => new Promise((r) => setTimeout(r, 10))

const notFollowing = { driver: 'pixii', kind: 'battery', status: 'not_following', reason: 'power_wrong_direction', severity: 'warning', evidence: 'none' }
const following = { driver: 'pixii', kind: 'battery', status: 'following', reason: 'idle', severity: 'info', evidence: 'measured' }

/** A home that streams, with its box's /api/status answering `rows`. */
function home(rows: unknown[] = [notFollowing]) {
  const api = vi.fn(async () => body({ control_feedback: rows }))
  const store = {
    session: {
      phase: 'streaming',
      caps: new Set([CAP_API_PASSTHROUGH]),
      fields: new Map([[FID.BATTERY_W, 2_000], [FID.MODE, 0]]),
      sources: new Map(),
      dispatchBlockedBy: [] as string[],
      plan: null,
    },
    api,
  }
  return { store, api, site: store as unknown as SiteStore }
}

describe('asking the box whether FTW is in control', () => {
  it('asks once on looking and says what needs a look', async () => {
    const { site, api } = home()
    const check = new ControlCheck(site)
    expect(check.attention).toEqual([])
    check.activate()
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(1))
    await settled()
    expect(api).toHaveBeenCalledWith({ method: 'GET', path: '/api/status' })
    expect(check.attention.map((r) => r.reason)).toEqual(['power_wrong_direction'])
    // A frame that changes nothing asks nothing.
    check.evaluate()
    check.evaluate()
    await settled()
    expect(api).toHaveBeenCalledTimes(1)
    check.destroy()
  })

  it('asks again when the stream says something that changes the answer', async () => {
    const { site, api, store } = home([following])
    const check = new ControlCheck(site)
    check.activate()
    await settled()
    store.session = { ...store.session, dispatchBlockedBy: ['meter'] }
    check.evaluate()
    await settled()
    expect(api).toHaveBeenCalledTimes(2)
    store.session = { ...store.session, fields: new Map([[FID.BATTERY_W, 2_000], [FID.MODE, 1]]) }
    check.evaluate()
    await settled()
    expect(api).toHaveBeenCalledTimes(3)
    check.destroy()
  })

  it('lets go of the answer when nobody looks, and asks again a minute on', async () => {
    const { site, api } = home()
    const check = new ControlCheck(site)
    const t = Date.now()
    check.activate(t)
    await settled()
    check.deactivate()
    expect(check.attention).toEqual([])
    // Back within the minute: the answer stands.
    check.activate(t + 1_000)
    await settled()
    expect(api).toHaveBeenCalledTimes(1)
    check.deactivate()
    check.activate(t + STANDS_MS + 1_000)
    await settled()
    expect(api).toHaveBeenCalledTimes(2)
    check.destroy()
  })

  it('asks nothing of a session that does not stream', async () => {
    const { site, api, store } = home()
    store.session = { ...store.session, phase: 'handshaking' }
    const check = new ControlCheck(site)
    check.activate()
    await settled()
    expect(api).not.toHaveBeenCalled()
    check.destroy()
  })

  it('says the box did not answer, and keeps the line quiet about devices', async () => {
    const { site, store } = home()
    store.api = vi.fn(async () => { throw new Error('gone') })
    const check = new ControlCheck(site)
    check.activate()
    await settled()
    expect(check.problem).toBe("Your box didn't answer. Still trying.")
    expect(check.attention).toEqual([])
    check.destroy()
  })
})

describe('when power moved enough to ask again', () => {
  const bat = FID.BATTERY_W
  const ev = FID.EV_W
  it('counts the battery and the car only, by 500 W or 30 %', () => {
    expect(moved(new Map([[bat, 2_000]]), new Map([[bat, 2_300]]))).toBe(false)
    expect(moved(new Map([[bat, -800]]), new Map([[bat, 2_300]]))).toBe(true)
    expect(moved(new Map([[bat, 600]]), new Map([[bat, 0]]))).toBe(true)
    expect(moved(new Map([[bat, 300], [ev, 400]]), new Map([[bat, 0], [ev, 0]]))).toBe(false)
    expect(moved(new Map([[ev, 6_000]]), new Map([[ev, 11_000]]))).toBe(true)
  })

  it('follows up while a device is still within its time to respond', () => {
    const waiting = { kind: 'battery', reason: 'waiting_response' }
    const car = { kind: 'ev', reason: 'waiting_response' }
    const idle = { kind: 'battery', reason: 'idle' }
    expect(followUpMs([idle])).toBeNull()
    expect(followUpMs([idle, waiting])).toBe(RESPONDS_MS)
    expect(followUpMs([waiting, car])).toBe(CAR_RESPONDS_MS)
  })
})

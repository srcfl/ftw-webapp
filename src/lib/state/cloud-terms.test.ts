/* Pairing accepts the FTW Cloud terms, and the box gets the grant once. The
 * same cases as the iPhone app's CloudConsentTests (srcfl/ftw-app), against
 * the simulated box: the owner's grant, the box's own answer, a viewer, an
 * old box, other terms and a box that could not take it. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { CLOUD_SCOPES, CAP_CLOUD_LINK } from '$lib/protocol/contract'
import { ROLE_VIEWER } from '$lib/protocol/messages'
import { SimBox } from '$lib/sim/box'
import { SiteStore } from './site.svelte'
// Loaded up front, as the shell's warm-up does: the grant imports it when due.
import './box-api'
import {
  CLOUD_POLICY,
  PAIRING_NOTE,
  TERMS_URL,
  acceptByPairing,
  audience,
  grantIfDue,
  owesGrant,
} from './cloud-terms'

const HOME = 'home-1'

/** A Storage of its own, so no case reads another's answer. */
function memory(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, String(v)),
  }
}

async function streaming(box: SimBox): Promise<SiteStore> {
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) {
    await vi.advanceTimersByTimeAsync(10)
  }
  expect(site.session.phase).toBe('streaming')
  return site
}

/** Run the grant beside the fake clock until it lands. */
async function grant(site: SiteStore, store: Storage) {
  let landed = false
  const done = grantIfDue(site, HOME, store).finally(() => (landed = true))
  for (let i = 0; i < 500 && !landed; i++) await vi.advanceTimersByTimeAsync(10)
  return done
}

describe('the FTW Cloud terms at pairing', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('says the iPhone’s words and opens the terms on ftw.energy', () => {
    expect(PAIRING_NOTE).toBe('By pairing you accept the FTW Cloud terms.')
    expect(TERMS_URL).toBe('https://ftw.energy/privacy#statistics')
  })

  it('gives the box one grant with every Cloud scope, and none after', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const store = memory()
    expect(audience(site)).toBe('owner')

    expect(await grant(site, store)).toBe('none')
    expect(box.api.cloud.grants).toBe(0)

    acceptByPairing(HOME, store)
    expect(owesGrant(HOME, store)).toBe(true)
    const api = vi.spyOn(site, 'api')
    expect(await grant(site, store)).toBe('granted')
    expect(box.api.cloud).toEqual({ on: true, policy: CLOUD_POLICY, grants: 1 })
    const post = api.mock.calls.map(([req]) => req).find((req) => req.method === 'POST')
    expect(post?.path).toBe('/api/cloud/grant')
    expect(JSON.parse(new TextDecoder().decode(post?.body ?? new Uint8Array()))).toEqual({ scopes: [...CLOUD_SCOPES], policy: CLOUD_POLICY })
    expect(owesGrant(HOME, store)).toBe(false)

    expect(await grant(site, store)).toBe('none')
    expect(box.api.cloud.grants).toBe(1)
    site.destroy()
  })

  it('takes the box’s answer when its page accepted the terms first, and never grants', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    box.api.acceptCloudOnBox()
    const site = await streaming(box)
    const store = memory()
    acceptByPairing(HOME, store)
    expect(await grant(site, store)).toBe('adopted')
    expect(box.api.cloud.grants).toBe(0)
    expect(owesGrant(HOME, store)).toBe(false)
    site.destroy()
  })

  it('grants nothing from a viewer, who owes nothing', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now(), role: ROLE_VIEWER })
    const site = await streaming(box)
    const store = memory()
    acceptByPairing(HOME, store)
    expect(audience(site)).toBe('viewer')
    expect(await grant(site, store)).toBe('none')
    expect(box.api.cloud.grants).toBe(0)
    expect(owesGrant(HOME, store)).toBe(false)
    site.destroy()
  })

  it('keeps the grant owed for a box without the uplink, and asks it nothing', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const caps = new Set(site.session.caps)
    caps.delete(CAP_CLOUD_LINK)
    vi.spyOn(site, 'session', 'get').mockReturnValue({ ...site.session, caps })
    const api = vi.spyOn(site, 'api')
    const store = memory()
    acceptByPairing(HOME, store)
    expect(audience(site)).toBe('ownerLater')
    expect(await grant(site, store)).toBe('later')
    expect(api).not.toHaveBeenCalled()
    expect(owesGrant(HOME, store)).toBe(true)
    site.destroy()
  })

  it('gives a box on other terms no grant under these, and keeps it owed', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const api = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation((req) =>
      req.path === '/api/cloud/stats-policy'
        ? Promise.resolve({ status: 200, headers: {}, body: new TextEncoder().encode('{"policy":"ftw-project-stats-2026-10-v1","available":true}') })
        : api(req)
    )
    const store = memory()
    acceptByPairing(HOME, store)
    expect(await grant(site, store)).toBe('later')
    expect(box.api.cloud.grants).toBe(0)
    expect(owesGrant(HOME, store)).toBe(true)
    site.destroy()
  })

  it('sends nothing when the box names other Cloud scopes than this app', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const api = site.api.bind(site)
    for (const scopes of [[...CLOUD_SCOPES, 'ftw.assets.read'], CLOUD_SCOPES.slice(1), null]) {
      const policy = {
        policy: 'ftw-project-stats-2026-10-v3',
        cloud_policy: CLOUD_POLICY,
        cloud_includes_statistics: true,
        ...(scopes ? { cloud_scopes: scopes } : {}),
      }
      const spy = vi.spyOn(site, 'api').mockImplementation((req) =>
        req.path === '/api/cloud/stats-policy'
          ? Promise.resolve({ status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify(policy)) })
          : api(req)
      )
      const store = memory()
      acceptByPairing(HOME, store)
      expect(await grant(site, store), JSON.stringify(scopes)).toBe('later')
      expect(spy.mock.calls.some(([req]) => req.method === 'POST'), 'a grant went out').toBe(false)
      expect(owesGrant(HOME, store)).toBe(true)
      spy.mockRestore()
    }
    expect(box.api.cloud.grants).toBe(0)
    site.destroy()
  })

  it('keeps the grant owed after a refused or failed POST, and sends it once', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const api = site.api.bind(site)
    for (const [status, answer] of [
      [400, '{"error":"grant request: unknown scope"}'],
      [500, '{"error":"could not save Cloud terms. Try again."}'],
      [503, '{"error":"the box is still starting"}'],
    ] as const) {
      const spy = vi.spyOn(site, 'api').mockImplementation((req) =>
        req.method === 'POST'
          ? Promise.resolve({ status, headers: {}, body: new TextEncoder().encode(answer) })
          : api(req)
      )
      const store = memory()
      acceptByPairing(HOME, store)
      expect(await grant(site, store), String(status)).toBe('later')
      // A while on the same connection: nothing asks again by itself.
      await vi.advanceTimersByTimeAsync(60_000)
      expect(spy.mock.calls.filter(([req]) => req.method === 'POST'), String(status)).toHaveLength(1)
      expect(owesGrant(HOME, store)).toBe(true)
      spy.mockRestore()
    }
    expect(box.api.cloud.on).toBe(false)
    site.destroy()
  })

  it('gives a grant that failed once the box can take it', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const api = site.api.bind(site)
    const failing = vi.spyOn(site, 'api').mockImplementation((req) =>
      req.method === 'POST'
        ? Promise.resolve({ status: 503, headers: {}, body: new TextEncoder().encode('{"error":"the box is still starting"}') })
        : api(req)
    )
    const store = memory()
    acceptByPairing(HOME, store)
    expect(await grant(site, store)).toBe('later')
    expect(owesGrant(HOME, store)).toBe(true)
    failing.mockRestore()
    expect(await grant(site, store)).toBe('granted')
    expect(box.api.cloud.on).toBe(true)
    expect(owesGrant(HOME, store)).toBe(false)
    site.destroy()
  })
})

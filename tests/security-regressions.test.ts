/* Regressions for what the adversarial review found.
 *
 * Each of these passed review as correct code and was wrong anyway. They are
 * kept together because they share a shape: a security property that held in
 * the happy path and quietly did not hold at the edge.
 */

import { describe, it, expect, beforeEach } from 'vitest'
import 'fake-indexeddb/auto'
import { x25519 } from '@noble/curves/ed25519.js'
import { HandshakeState, NoiseError } from '$lib/crypto/noise'
import { db, resetDbForTests } from '$lib/store/db'
import { cacheKey, sealJson, unsealJson } from '$lib/store/seal'
import { saveSnapshot, loadSnapshot } from '$lib/store/snapshot'
import { forgetEverything } from '$lib/store/reset'

// ---------------------------------------------------------------------------

describe('a handshake cannot be split twice', () => {
  // Splitting twice mints two send ciphers holding the same key, both at
  // nonce 0. The first frame of each then encrypts under an identical
  // (key, nonce) pair, which hands an observer the XOR of two plaintexts and
  // makes Poly1305 authenticators forgeable. The obvious way to write
  // reconnection is to keep the handshake and split again.
  async function completedPair() {
    const boxSecret = x25519.utils.randomSecretKey()
    const boxPublic = x25519.getPublicKey(boxSecret)
    const appSecret = x25519.utils.randomSecretKey()

    const app = HandshakeState.initiator({
      staticKey: { secretKey: appSecret, publicKey: x25519.getPublicKey(appSecret) },
      remoteStatic: boxPublic,
    })
    const box = HandshakeState.responder({
      staticKey: { secretKey: boxSecret, publicKey: boxPublic },
    })

    await box.readMessage(await app.writeMessage())
    await app.readMessage(await box.writeMessage())
    return { app, box }
  }

  it('refuses a second split', async () => {
    const { app } = await completedPair()
    expect(() => app.split()).not.toThrow()
    expect(() => app.split()).toThrow(NoiseError)
  })

  it('names the state rather than failing obscurely', async () => {
    const { box } = await completedPair()
    box.split()
    try {
      box.split()
      expect.unreachable('second split should throw')
    } catch (e) {
      expect((e as NoiseError).message).toMatch(/already split/)
    }
  })
})

// ---------------------------------------------------------------------------

describe('forgetting a device forgets the readings too', () => {
  beforeEach(async () => {
    resetDbForTests()
    const database = await db()
    for (const s of ['meta', 'keys', 'sites', 'snapshot', 'tiles', 'prefs'] as const) {
      await database.clear(s)
    }
  })

  it('leaves nothing that can paint the previous household on first frame', async () => {
    // The failure this replaces: identity was cleared from one database while
    // the sealed snapshot and its key stayed in another, so a phone handed on
    // would still show the last owner's home.
    await saveSnapshot({
      siteId: 'sim-0001',
      savedAtMs: Date.now(),
      uptimeMs: 1000,
      fields: { 2: 11400 },
      sources: {},
      dispatchBlockedBy: [],
      dict: {},
      controlRev: 1,
    })
    expect(await loadSnapshot('sim-0001')).not.toBeNull()

    const vault = memoryVault()
    await forgetEverything(vault)

    expect(await loadSnapshot('sim-0001')).toBeNull()
  })

  it('destroys the key, not just the rows', async () => {
    const before = await cacheKey()
    const sealed = await sealJson(before, { gridW: 11400 })

    await forgetEverything(memoryVault())

    // A fresh key must not open what the old one sealed, or "start over"
    // would leave recoverable data behind on the disk.
    const after = await cacheKey()
    expect(after).not.toBe(before)
    expect(await unsealJson(after, sealed)).toBeNull()
  })

  it('keeps preferences, which are not the previous owner data', async () => {
    const database = await db()
    await database.put('prefs', 'dark', 'theme')

    await forgetEverything(memoryVault())

    // Losing the theme would make a reset feel like a fault.
    expect(await database.get('prefs', 'theme')).toBe('dark')
  })
})

function memoryVault() {
  const m = new Map<string, unknown>()
  return {
    get: async (k: string) => m.get(k),
    put: async (k: string, v: unknown) => void m.set(k, v),
    del: async (k: string) => void m.delete(k),
  }
}

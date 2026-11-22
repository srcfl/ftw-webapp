/* The plan the box pushes unasked.
 *
 * A plan does not only arrive as an answer. The box replans after a mode
 * change made from any phone and pushes the result with no request id,
 * because nobody on this connection asked. The session keeps that copy; a
 * store holding its own caught only the answers, so a long-lived connection
 * drained to "no plan for right now" while the box's intent moved on.
 */

import { describe, it, expect, vi } from 'vitest'
import 'fake-indexeddb/auto'
import { SiteStore } from './site.svelte'
import { PlanStore } from './plan.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { OP_SET_MODE } from '$lib/protocol/messages'
import { MOVE_HOLD_MS } from './plan.svelte'

describe('a replan this phone never asked for', () => {
  it('reaches the plan on screen', async () => {
    const box = new SimBox({})
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })

    // Nothing has been asked for, and nothing has been pushed.
    expect(store.plan).toBeNull()

    // A mode change straight over the wire — as another phone's would land —
    // never touching this store's load(). The box replans and pushes the
    // result with no pending id to claim it.
    const result = await site.command(OP_SET_MODE, { mode: 'planner_self' })
    expect(result.state, 'the mode change failed, so no replan is coming').toBe('applied')

    await vi.waitFor(() => expect(store.plan).not.toBeNull(), { timeout: 2_000 })
    expect(store.plan!.rev).toBeGreaterThan(1)

    site.destroy()
  })
})

describe('the mode the Plan store offers a way back from', () => {
  async function connected(mode?: string) {
    const box = new SimBox(mode ? { mode } : {})
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })
    return { box, site, store }
  }

  it('treats a planner mode as the plan, and hides planner keys from the manual list', async () => {
    const { store } = await connected()
    expect(store.inManual).toBe(false)
    expect(store.manualModes.every((m) => !m.key.startsWith('planner_'))).toBe(true)
    expect(store.manualModes.some((m) => m.key === 'self_consumption')).toBe(true)
    expect(store.manualModes.some((m) => m.key === 'planner_self')).toBe(false)
    store.destroy()
  })

  it('follows mapped_mode when handing the house back to the plan', async () => {
    const { store, box, site } = await connected('self_consumption')
    await store.load()
    await store.setPrefs({ battery_export: 'allowed' })
    expect(box.mode, 'a prefs write must not leave a manual mode on its own').toBe('self_consumption')
    expect(box.batteryExport).toBe('allowed')
    const sent = vi.spyOn(site, 'command')
    await store.usePlan()
    expect(box.mode).toBe('planner_arbitrage')
    expect(sent.mock.calls.some((c) => c[0] === 'site.mode.set' && c[1]?.mode === 'planner_arbitrage')).toBe(
      true
    )
    expect(sent.mock.calls.some((c) => c[1]?.mode === 'planner_passive_arbitrage')).toBe(false)
    store.destroy()
    site.destroy()
  })

  it('uses the passive mode when the prefs read fails', async () => {
    const { store, box, site } = await connected('self_consumption')
    await store.load()
    await store.setPrefs({ battery_export: 'allowed' })
    const api = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation(async (req) => {
      if (req.path === '/api/planner/prefs') throw new Error('down')
      return api(req)
    })
    await store.usePlan()
    expect(box.mode).toBe('planner_passive_arbitrage')
    store.destroy()
    site.destroy()
  })

  it('treats Self (manual) as a manual fallback, not a plan', async () => {
    const { store, site } = await connected()
    await store.setMode('self_consumption')
    expect(store.inManual).toBe(true)
    expect(store.shownMode).toBe('self_consumption')
    expect(site.session.modes.find((m) => m.key === store.shownMode)?.tier).toBe('advanced')
    store.destroy()
  })

  it('waits for the in-flight request before accepting another mode', async () => {
    const box = new SimBox({})
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs: 60 }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })
    const sent = vi.spyOn(site, 'command')

    const first = store.setMode('self_consumption')
    expect(store.sending).toBe(true)
    await store.setMode('idle')
    expect(sent).toHaveBeenCalledTimes(1)
    expect(store.shownMode).toBe('self_consumption')

    await first
    expect(box.mode).toBe('self_consumption')
    await store.setMode('idle')
    expect(sent).toHaveBeenCalledTimes(2)
    expect(store.change?.result).toBe('applied')
    expect(box.mode).toBe('idle')
    expect(store.shownMode).toBe('idle')
    store.destroy()
    site.destroy()
  })
})


describe('planner preference changes from another client', () => {
  it('ignores a preference read sent before this phone changed the margin', async () => {
    const box = new SimBox({})
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })
    await store.load()
    const old = box.plannerPrefsBody()
    let finish!: (value: Awaited<ReturnType<SiteStore['api']>>) => void
    const pending = new Promise<Awaited<ReturnType<SiteStore['api']>>>((resolve) => { finish = resolve })
    const api = site.api.bind(site)
    let reading = false
    vi.spyOn(site, 'api').mockImplementationOnce(async (request) => {
      expect(request.path).toBe('/api/planner/prefs')
      reading = true
      return pending
    }).mockImplementation(api)
    const load = store.load()
    await vi.waitFor(() => expect(reading).toBe(true))
    await store.setPrefs({ safety_k: 0.15 })
    finish({ status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(old)) })
    await load
    expect(store.prefs!.safetyK).toBe(0.15)
    store.destroy()
    site.destroy()
  })

  it('keeps the box export permission when this phone changes style from an old read', async () => {
    const box = new SimBox({})
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })
    await store.load()
    expect(store.prefs!.batteryExport).toBe('unknown')
    await site.command('planner.prefs.set', { battery_export: 'allowed' })
    const sent = vi.spyOn(site, 'command')
    await store.setPrefs({ safety_k: 0.15 })
    expect(sent.mock.calls[0]).toEqual(['planner.prefs.set', { safety_k: 0.15 }])
    expect(box.batteryExport).toBe('allowed')
    expect(box.safetyK).toBe(0.15)
    store.destroy()
    site.destroy()
  })
})

// The iPhone's ModeTests, against the simulator.
describe('a change of how the home is run', () => {
  async function connected(opts: ConstructorParameters<typeof SimBox>[0] = {}, latencyMs = 0) {
    const box = new SimBox(opts)
    const site = new SiteStore('test')
    const store = new PlanStore(site)
    site.connect(new LoopbackCarrier(box, { latencyMs }))
    await vi.waitFor(() => expect(site.session.phase).toBe('streaming'), { timeout: 2_000 })
    return { box, site, store }
  }

  it('says sent, received, then what the box did', async () => {
    const { store, site } = await connected({}, 40)
    expect(store.label).toBe('Plan')
    await store.load()
    expect(store.label).toBe('Plan · Balanced')
    const change = store.setMode('self_consumption')
    // At once: the choice, and "Sent". Nothing the box has not said.
    expect(store.shownMode).toBe('self_consumption')
    expect(store.actualMode).toBe('planner_passive_arbitrage')
    expect(store.outcome?.sent).toBe('done')
    expect(store.outcome?.received).toBe('active')
    expect(store.outcome?.text).toBe('Sending Own use to your box…')
    await change
    expect(store.change?.result).toBe('applied')
    expect(store.outcome?.done).toBe('done')
    expect(store.outcome?.text).toBe('Your box now runs Own use.')
    store.destroy()
    site.destroy()
  })

  it('snaps back on a refusal, with the reason in words', async () => {
    const { store, site } = await connected({ faults: { failPreconditions: true } })
    await store.setMode('idle')
    expect(store.change?.result).toEqual({ refused: 'Something changed at home while this was sending. Try again.' })
    expect(store.outcome?.tone).toBe('failed')
    expect(store.shownMode).toBe('planner_passive_arbitrage')
    store.destroy()
    site.destroy()
  })

  it('keeps a change taken and never confirmed apart, and shows the box its own mode', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const { store, site } = await connected({ faults: { neverConfirm: true } })
      const change = store.setMode('idle')
      await vi.advanceTimersByTimeAsync(16_000)
      await change
      expect(store.change?.result).toBe('unconfirmed')
      expect(store.outcome?.tone).toBe('warning')
      expect(store.shownMode).toBe('planner_passive_arbitrage')
      store.destroy()
      site.destroy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('sends a planning style as a preference, and the sale apart from it', async () => {
    const { store, site, box } = await connected()
    await store.load()
    expect(store.prefs?.safetyK).toBe(0.3)
    const change = store.setStyle(0.6)
    expect(store.prefs?.safetyK).toBe(0.6)
    await change
    expect(box.safetyK).toBe(0.6)
    expect(store.outcome?.text).toBe('The planning style is now Careful.')
    expect(store.label).toBe('Plan · Careful')
    // The same stop again sends nothing.
    const sent = vi.spyOn(site, 'command')
    await store.setStyle(0.6)
    expect(sent).not.toHaveBeenCalled()
    // Not yet asked shows off; turning it on asks.
    expect(store.prefs?.batteryExport).toBe('unknown')
    expect(store.shownExport).toBe(false)
    await store.setExport(true)
    expect(box.batteryExport).toBe('allowed')
    expect(store.outcome?.text).toBe('The battery may now sell when it pays.')
    store.destroy()
    site.destroy()
  })

  it("sets the plan a change of the person's own brought beside the one before", async () => {
    const { store, site } = await connected()
    await store.load()
    const before = store.plan!
    store.take(before)
    await store.setMode('self_consumption')
    await vi.waitFor(() => expect(store.plan!.rev).toBeGreaterThan(before.rev))
    store.take(store.plan)
    expect(store.move?.before.rev).toBe(before.rev)
    // The box's own replan, past the hold, ends the comparison.
    const later = { ...store.plan!, rev: store.plan!.rev + 1 }
    store.take(later, Date.now() + MOVE_HOLD_MS + 1)
    expect(store.move).toBeNull()
    store.destroy()
    site.destroy()
  })
})

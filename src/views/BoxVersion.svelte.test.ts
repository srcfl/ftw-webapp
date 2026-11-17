/* Updating the box, from the tap to the version that runs after the restart.
 *
 * Real Session, real SimBox, real loopback carrier: the box downloads, checks,
 * restarts, drops the session and comes back on the new version, and the app
 * reconnects by itself. The passkey ceremony is stubbed at the module the app
 * calls, so the refusal that asks for it still crosses the wire.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@testing-library/svelte'
import BoxVersion from './BoxVersion.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { ROLE_VIEWER, type ApiReq } from '$lib/protocol/messages'
import { decodeFrame } from '$lib/protocol/frame'

vi.mock('$lib/identity/stepup', () => ({
  stepUp: vi.fn(async () => 'done'),
  stepUpHelp: (o: string) =>
    o === 'declined'
      ? 'That needs your face or fingerprint. Try again when you are ready.'
      : 'This phone cannot confirm it is yours. Changes have to be made on your box.',
}))

const NOON = new Date(2026, 10, 17, 12, 0, 0).getTime()

function open(role?: string) {
  const box = new SimBox({ now: () => Date.now(), ...(role ? { role } : {}) })
  // Short enough for a test, in the box's own order.
  Object.assign(box.update, { downloadMs: 1_000, checkMs: 500, shutdownMs: 500, restartMs: 2_000 })
  const site = new SiteStore('test')
  const carrier = new LoopbackCarrier(box, { latencyMs: 0 })
  site.connect(carrier)
  return { box, site, carrier }
}

/** The wire drops as the update request goes out, so the box never gets
 * it, and comes back a second later. */
function loseTheUpdateRequest(box: SimBox, carrier: LoopbackCarrier) {
  const receive = box.receive.bind(box)
  let lost = false
  box.receive = (bytes: Uint8Array) => {
    const { t, b } = decodeFrame(bytes).envelope
    if (!lost && t === 'api.req' && (b as ApiReq).path === '/api/version/update') {
      lost = true
      carrier.drop()
      setTimeout(() => carrier.restore(), 1_000)
      return
    }
    receive(bytes)
  }
}

function text(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

function button(pattern: RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => pattern.test(b.textContent ?? '')) as
    | HTMLButtonElement
    | undefined
}

async function step(ms: number) {
  await vi.advanceTimersByTimeAsync(ms)
}

describe('updating the box from the web app', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const { stepUp } = await import('$lib/identity/stepup')
    vi.mocked(stepUp).mockReset()
    vi.mocked(stepUp).mockResolvedValue('done')
  })

  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
  })

  it('reads the version without a ceremony, then updates through the restart with one', async () => {
    const { box, site } = open()
    // Long enough that a status read every 2 s sees the download.
    box.update.downloadMs = 4_000
    const { stepUp } = await import('$lib/identity/stepup')
    render(BoxVersion, { props: { site } })
    await step(500)

    expect(text()).toMatch(/Runs now ?v0\.164\.0-beta\.1/)
    expect(text()).toMatch(/Newer version ?v0\.165\.0-beta\.1/)
    expect(text()).toMatch(/If it does not start, your box goes back to v0\.164\.0-beta\.1/)
    expect(vi.mocked(stepUp), 'reading the version prompted').not.toHaveBeenCalled()
    expect(box.update.accepted, 'the screen started an update on sight').toBe(0)

    button(/Update FTW/)!.click()
    await step(400)
    expect(box.update.accepted).toBe(1)
    expect(vi.mocked(stepUp)).toHaveBeenCalledOnce()

    // Download, then check: the app reads the box's saved status every 2 s.
    let sawDownload = false
    for (let i = 0; i < 4 && !sawDownload; i++) {
      await step(500)
      sawDownload = /Downloading v0\.165\.0-beta\.1/.test(text())
    }
    expect(sawDownload, text()).toBe(true)

    // The box goes, and the app says it waits rather than claim a failure.
    let away = false
    for (let i = 0; i < 12 && !away; i++) {
      await step(250)
      away = /(restarting|Waiting for your box)\. This app reconnects by itself/.test(text())
    }
    expect(away, text()).toBe(true)

    // Back on the new version: the hello names it and the status says done.
    await step(4_000)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 runs on your box\./)
    expect(text()).toMatch(/Runs now ?v0\.165\.0-beta\.1/)
    expect(text(), 'the offer said again what the headline says').not.toMatch(/FTW is up to date\./)
    expect(text()).not.toMatch(/Newer version/)
    expect(button(/Update FTW/)).toBeUndefined()
    expect(vi.mocked(stepUp), 'the update cost more than one ceremony').toHaveBeenCalledOnce()
  })

  it('says the version did not start, and offers it again with retry', async () => {
    const { box, site } = open()
    box.update.failsToStart = true
    render(BoxVersion, { props: { site } })
    await step(500)

    button(/Update FTW/)!.click()
    await step(10_000)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 did not start, so your box went back to v0\.164\.0-beta\.1\./)
    expect(text()).toMatch(/The box said: New Core did not reach readiness/)

    const again = button(/Try this version again/)
    expect(again).toBeDefined()
    again!.click()
    await step(10_000)
    expect(box.update.accepted).toBe(2)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 runs on your box\./)
  })

  it('explains a refusal from the box’s own state and changes nothing', async () => {
    const { box, site } = open()
    render(BoxVersion, { props: { site } })
    await step(500)
    // Meanwhile the box finds the release changes stored data.
    box.update.fullBackupRequired = true
    button(/Update FTW/)!.click()
    await step(500)

    expect(box.update.accepted).toBe(0)
    expect(text()).toMatch(/Your box did not start the update\. Nothing has changed\./)
    expect(text()).toMatch(/changes how your box stores its data/)
    expect(button(/Update FTW/)).toBeUndefined()
  })

  it('keeps the update when the ceremony is declined', async () => {
    const { box, site } = open()
    const { stepUp } = await import('$lib/identity/stepup')
    vi.mocked(stepUp).mockResolvedValue('declined')
    render(BoxVersion, { props: { site } })
    await step(500)
    button(/Update FTW/)!.click()
    await step(500)

    expect(box.update.accepted).toBe(0)
    expect(text()).toMatch(/That needs your face or fingerprint/)
    expect(button(/Update FTW/)).toBeDefined()
  })

  it('says who updates FTW on Docker and on Home Assistant, with no button', async () => {
    const docker = open()
    docker.box.update.install = 'docker'
    render(BoxVersion, { props: { site: docker.site } })
    await step(500)
    expect(text()).toMatch(/With Docker, change FTW_VERSION in \.env and run docker compose up -d --build\./)
    expect(button(/Update FTW/)).toBeUndefined()
    document.body.replaceChildren()

    const ha = open()
    ha.box.update.install = 'homeAssistant'
    render(BoxVersion, { props: { site: ha.site } })
    await step(500)
    expect(text()).toMatch(/Home Assistant installs FTW's updates on this box\./)
    expect(text()).toMatch(/Home Assistant app ?0\.164\.0-beta\.1/)
    expect(button(/Update FTW/)).toBeUndefined()
  })

  it('asks before the ceremony on a Core that wants one for the check', async () => {
    const { box, site } = open()
    box.update.checkNeedsStepUp = true
    const { stepUp } = await import('$lib/identity/stepup')
    render(BoxVersion, { props: { site } })
    await step(500)

    expect(vi.mocked(stepUp), 'an old box made the screen prompt on sight').not.toHaveBeenCalled()
    expect(text()).toMatch(/wants to know it is you before it says/)
    button(/Check for a newer version/)!.click()
    await step(500)
    expect(vi.mocked(stepUp)).toHaveBeenCalledOnce()
    expect(text()).toMatch(/Newer version ?v0\.165\.0-beta\.1/)
    expect(button(/Update FTW/)).toBeDefined()
  })

  it('shows a viewer the version and nothing to press', async () => {
    const { site } = open(ROLE_VIEWER)
    render(BoxVersion, { props: { site } })
    await step(500)
    expect(text()).toMatch(/Runs now ?v0\.164\.0-beta\.1/)
    expect(text()).toMatch(/Updates are chosen by this home's owner\./)
    expect(document.querySelectorAll('button')).toHaveLength(0)
  })

  it('offers the update again when the request never reached the box', async () => {
    const { box, site, carrier } = open()
    render(BoxVersion, { props: { site } })
    await step(500)
    loseTheUpdateRequest(box, carrier)

    button(/Update FTW/)!.click()
    await step(20_000)
    expect(box.update.accepted, 'the request was sent again by itself').toBe(0)
    expect(text()).not.toMatch(/Your box accepted the update\./)
    expect(text()).toMatch(/Your box did not start the update\. Nothing has changed\./)
    expect(button(/Update FTW/)).toBeDefined()

    button(/Update FTW/)!.click()
    await step(10_000)
    expect(box.update.accepted).toBe(1)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 runs on your box\./)
  })

  it('keeps the button when the box answers 503 while it starts', async () => {
    const { box, site } = open()
    render(BoxVersion, { props: { site } })
    await step(500)
    // The status read before the request, then the request itself.
    box.update.unavailable = 2

    button(/Update FTW/)!.click()
    await step(500)
    expect(box.update.accepted).toBe(0)
    expect(text(), 'a native box was taken for Docker').not.toMatch(/Docker/)
    expect(text()).toMatch(/Your box is still starting\. Nothing has changed\. Try again in a moment\./)
    expect(button(/Update FTW/)).toBeDefined()
  })

  it('reads again by itself when the first read finds the box starting', async () => {
    const { box, site } = open()
    box.update.unavailable = 1
    render(BoxVersion, { props: { site } })
    await step(500)
    expect(text()).toMatch(/Reading your box…/)

    await step(10_000)
    expect(text()).toMatch(/Newer version ?v0\.165\.0-beta\.1/)
    expect(button(/Update FTW/)).toBeDefined()
  })

  it('finds an update under way once a Core that wants a ceremony says', async () => {
    const { box, site } = open()
    box.update.checkNeedsStepUp = true
    box.update.downloadMs = 4_000
    render(BoxVersion, { props: { site } })
    await step(500)
    // Started on the box's own page.
    box.update.start(null, (offMs, boot) => box.restart(offMs, boot))
    button(/Check for a newer version/)!.click()
    await step(500)
    expect(text()).toMatch(/Your box accepted the update\.|Downloading v0\.165\.0-beta\.1/)
    expect(button(/Update FTW/), 'the update the box runs was offered again').toBeUndefined()
    await step(15_000)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 runs on your box\./)
  })

  it('follows an update the box already runs when the screen opens', async () => {
    const { box, site } = open()
    box.update.downloadMs = 4_000
    await step(300)
    // Started on the box's own page.
    box.update.start(null, (offMs, boot) => box.restart(offMs, boot))
    render(BoxVersion, { props: { site } })
    await step(500)
    expect(text()).toMatch(/Your box accepted the update\./)
    expect(button(/Update FTW/)).toBeUndefined()
    await step(2_000)
    expect(text(), text()).toMatch(/Downloading v0\.165\.0-beta\.1|Checking v0\.165\.0-beta\.1/)
    expect(button(/Update FTW/)).toBeUndefined()
    await step(10_000)
    expect(text()).toMatch(/v0\.165\.0-beta\.1 runs on your box\./)
  })
})

describe('opened from "A newer FTW is ready"', () => {
  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.useRealTimers()
  })

  it('scrolls to the version, then puts the address back', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    history.replaceState(null, '', '/#/home?version')
    const { site } = open()
    render(BoxVersion, { props: { site } })
    // jsdom lays nothing out, so the heading never reads as shown and the
    // screen scrolls when its wait runs out.
    await step(4_000)

    expect(scrolled).toHaveBeenCalledOnce()
    expect((scrolled.mock.contexts[0] as HTMLElement).id).toBe('box-version')
    expect(location.hash).toBe('#/home')
  })

  it('reads the version again, since the notice may be newer than the screen', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    Element.prototype.scrollIntoView = vi.fn()
    const { box, site } = open()
    box.update.latest = box.update.current
    render(BoxVersion, { props: { site } })
    await step(500)
    expect(text()).toMatch(/FTW is up to date\./)

    // A release appears, and its notice is tapped while the screen is open.
    box.update.latest = 'v0.165.0-beta.1'
    history.replaceState(null, '', '/#/home?version')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await step(500)
    expect(text()).toMatch(/Newer version ?v0\.165\.0-beta\.1/)
    expect(button(/Update FTW/)).toBeDefined()
  })

  it('leaves the address alone once the owner has gone elsewhere', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(NOON)
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    history.replaceState(null, '', '/#/home?version')
    const { site } = open()
    render(BoxVersion, { props: { site } })
    await step(200)

    history.replaceState(null, '', '/#/plan')
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    await step(4_000)
    expect(scrolled, 'a hidden screen scrolled').not.toHaveBeenCalled()
    expect(location.hash).toBe('#/plan')
  })
})

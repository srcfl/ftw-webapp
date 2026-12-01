/* The one-time ask to share with research, from the tap to the box.
 *
 * Real Session, real SimBox, real loopback carrier. The answer needs no
 * passkey, so the ceremony is not stubbed: a prompt would fail the test. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/svelte'
import ResearchAsk from './ResearchAsk.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { SimBox } from '$lib/sim/box'
import { ROLE_VIEWER } from '$lib/protocol/messages'

function open(box: SimBox) {
  const site = new SiteStore('test')
  site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
  return site
}

function text(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

function buttonSaying(pattern: RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => pattern.test((b.textContent ?? '').trim())) as
    | HTMLButtonElement
    | undefined
}

describe('the research ask', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('asks the owner once, with two equal answers and what goes', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    expect(text()).toMatch(/Help FTW plan better/)
    expect(text()).toMatch(
      /Share your home's energy data with FTW research\. It trains better forecasts and plans for every home\. We'd really appreciate it\./
    )
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'What goes')
    expect(link?.getAttribute('href')).toBe('https://ftw.energy/privacy#research')

    const share = buttonSaying(/^Share$/)!
    const notNow = buttonSaying(/^Not now$/)!
    expect(share.outerHTML.replace('Share', 'X'), 'one answer drawn heavier than the other').toBe(
      notNow.outerHTML.replace('Not now', 'X')
    )
    expect(box.api.research.answers, 'the ask answered itself').toEqual([])
  })

  it('shares on Share, and the card does not come back', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    buttonSaying(/^Share$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research).toMatchObject({ sharing: true, asked: true, answers: [{ sharing: true }] })
    expect(text()).not.toMatch(/Help FTW plan better/)

    // The next launch reads the box, which keeps the answer.
    document.body.replaceChildren()
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).not.toMatch(/Help FTW plan better/)
  })

  it('stays off on Not now, and the card does not come back', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    buttonSaying(/^Not now$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research).toMatchObject({ sharing: false, asked: true, answers: [{ sharing: false }] })
    expect(text()).not.toMatch(/Help FTW plan better/)

    document.body.replaceChildren()
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).not.toMatch(/Help FTW plan better/)
  })

  it('says what happened and keeps the card when the box cannot take the answer', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = open(box)
    const real = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation(async (req) =>
      req.method === 'POST'
        ? { status: 503, headers: {}, body: new TextEncoder().encode('{"error":"starting"}') }
        : real(req)
    )
    render(ResearchAsk, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)

    buttonSaying(/^Share$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(text()).toMatch(/Your box can't answer that yet\. Still trying\./)
    expect(text()).toMatch(/Help FTW plan better/)
    expect(buttonSaying(/^Share$/)!.disabled).toBe(false)
    expect(box.api.research.sharing).toBe(false)
  })

  it('reads the box once a connection, not once a frame', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = open(box)
    const api = vi.spyOn(site, 'api')
    render(ResearchAsk, { props: { site } })
    for (let i = 0; i < 5; i++) {
      box.tick(1000)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(api.mock.calls.filter(([req]) => req.path === '/api/research/share')).toHaveLength(1)
  })

  it('leaves sharing on when it was turned on elsewhere while the card was open', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchAsk, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    // Settings on another phone says yes; this card is still up.
    const other = open(box)
    await vi.advanceTimersByTimeAsync(500)
    const { researchShare } = await import('$lib/state/research-share.svelte')
    const elsewhere = researchShare(other).answer(true)
    await vi.advanceTimersByTimeAsync(500)
    await elsewhere

    buttonSaying(/^Not now$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research).toMatchObject({ sharing: true, answers: [{ sharing: true }] })
    expect(text()).not.toMatch(/Help FTW plan better/)
  })

  it('shows nothing to a viewer, on a site a partner controls, or off Now', async () => {
    vi.useFakeTimers()
    const viewer = new SimBox({ now: () => Date.now(), role: ROLE_VIEWER })
    render(ResearchAsk, { props: { site: open(viewer) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).toBe('')

    document.body.replaceChildren()
    const partner = new SimBox({ now: () => Date.now() })
    partner.api.researchAllowed = false
    render(ResearchAsk, { props: { site: open(partner) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).toBe('')

    document.body.replaceChildren()
    render(ResearchAsk, { props: { site: open(new SimBox({ now: () => Date.now() })), shown: false } })
    await vi.advanceTimersByTimeAsync(500)
    expect(text()).toBe('')
  })
})

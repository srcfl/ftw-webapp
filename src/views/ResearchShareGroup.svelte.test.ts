/* Settings › sharing with research: on in one tap, the research id while
 * sharing, off only after a confirm that says what happens to the days sent,
 * a partner-run site held off, and nothing for a viewer.
 *
 * Real Session, real SimBox, real loopback carrier. No passkey is stubbed:
 * the answer needs none. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/svelte'
import ResearchShareGroup from './ResearchShareGroup.svelte'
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

/** The one line under the switch. */
function fact(): string | null | undefined {
  return document.querySelector('.footer p')?.textContent
}

/** The research id under the switch, as an owner would select it. */
function shownId(): string | null | undefined {
  return document.querySelector('.footer .id.selectable')?.textContent
}

const HEX32 = /^[0-9a-f]{32}$/

function toggle(): HTMLInputElement {
  return document.querySelector('[data-testid="settings-research"] input')!
}

function buttonSaying(pattern: RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => pattern.test((b.textContent ?? '').trim())) as
    | HTMLButtonElement
    | undefined
}

describe('sharing with research in Settings', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('turns on in one tap and says how many days went', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    expect(text()).toMatch(/Share with research/)
    expect(fact()).toBe('Off.')
    const link = [...document.querySelectorAll('a')].find((a) => /What goes/.test(a.textContent ?? ''))
    expect(link?.getAttribute('href')).toBe('https://ftw.energy/privacy#research')
    expect(toggle().checked, 'on before anyone said yes').toBe(false)
    expect(text()).not.toMatch(/Research id/)

    toggle().click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research.answers).toEqual([{ sharing: true }])
    expect(toggle().checked).toBe(true)
    expect(fact()).toBe('On. 0 days sent.')
    expect(shownId()).toMatch(HEX32)
    expect(text()).toContain(`Research id ${shownId()}`)
  })

  it('stops without deleting, and gives the id to email first', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    toggle().click()
    await vi.advanceTimersByTimeAsync(500)
    const id = shownId()!
    expect(id).toMatch(HEX32)

    toggle().click()
    await vi.advanceTimersByTimeAsync(10)
    expect(text()).toMatch(/Stop sharing\?/)
    expect(text()).toContain(
      `Days already sent stay with research. To have them deleted, email this id to support@sourceful.energy: ${id}. Note it first, because the box forgets it when you stop.`
    )
    // The id can be selected and copied where the confirm gives it.
    expect(document.querySelector('.more.selectable')?.textContent).toContain(id)
    expect(text()).not.toMatch(/delete everything/)
    expect(buttonSaying(/^Stop and delete$/)).toBeUndefined()
    expect(box.api.research.answers, 'off went before the confirm').toEqual([{ sharing: true }])

    buttonSaying(/^Stop sharing$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research).toMatchObject({ sharing: false, answers: [{ sharing: true }, { sharing: false }] })
    expect(toggle().checked).toBe(false)
    expect(fact(), 'nothing is being deleted').toBe('Off.')
    expect(text()).not.toMatch(/Research id/)
    expect(text()).not.toMatch(/Stop sharing\?/)
  })

  it('on a box under the old promise, asks before it stops and deletes, and Cancel keeps sharing', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    box.api.researchStopDeletes = true
    const site = open(box)
    render(ResearchShareGroup, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)
    toggle().click()
    await vi.advanceTimersByTimeAsync(500)

    toggle().click()
    await vi.advanceTimersByTimeAsync(10)
    expect(text()).toMatch(/Stop sharing and delete everything this box has sent\?/)
    expect(text(), 'the old promise needs no email').not.toMatch(/support@/)
    expect(box.api.research.answers, 'off went before the confirm').toEqual([{ sharing: true }])
    // The switch waits off while the box streams on underneath.
    for (let i = 0; i < 3; i++) {
      box.tick(1000)
      await vi.advanceTimersByTimeAsync(1000)
    }
    expect(toggle().checked, 'a frame put the switch back on mid-confirm').toBe(false)

    buttonSaying(/^Cancel$/)!.click()
    await vi.advanceTimersByTimeAsync(10)
    expect(toggle().checked).toBe(true)
    expect(text()).not.toMatch(/Stop sharing and delete/)
    expect(box.api.research.answers).toEqual([{ sharing: true }])

    toggle().click()
    await vi.advanceTimersByTimeAsync(10)
    buttonSaying(/^Stop and delete$/)!.click()
    await vi.advanceTimersByTimeAsync(500)

    expect(box.api.research).toMatchObject({ sharing: false, answers: [{ sharing: true }, { sharing: false }] })
    expect(toggle().checked).toBe(false)
    expect(fact()).toBe('Off. Deleting what was sent…')

    // The box deletes in the background; the next connection reads it done.
    document.body.replaceChildren()
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(fact()).toBe('Off.')
  })

  it('reads the box once a connection, not once a frame', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = open(box)
    const api = vi.spyOn(site, 'api')
    render(ResearchShareGroup, { props: { site } })
    for (let i = 0; i < 5; i++) {
      box.tick(1000)
      await vi.advanceTimersByTimeAsync(1000)
    }
    const reads = api.mock.calls.filter(([req]) => req.path === '/api/research/share')
    expect(reads).toHaveLength(1)
  })

  it('leaves the switch where it was and says why when the box refuses', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = open(box)
    const real = site.api.bind(site)
    vi.spyOn(site, 'api').mockImplementation(async (req) =>
      req.method === 'POST'
        ? { status: 500, headers: {}, body: new TextEncoder().encode('{"error":"disk full"}') }
        : real(req)
    )
    render(ResearchShareGroup, { props: { site } })
    await vi.advanceTimersByTimeAsync(500)

    toggle().click()
    await vi.advanceTimersByTimeAsync(500)

    expect(toggle().checked).toBe(false)
    expect(text()).toMatch(/Something went wrong on your box\. Nothing has changed\./)
    expect(text()).not.toMatch(/disk full/)
  })

  it('holds the switch off on a site a partner controls', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    box.api.researchAllowed = false
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    expect(text()).toMatch(/Share with research/)
    expect(fact()).toBe('Off. A partner controls this home.')
    expect(toggle().checked).toBe(false)
    expect(toggle().disabled).toBe(true)
  })

  it('still lets a home that shares stop after a partner takes the site', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    toggle().click()
    await vi.advanceTimersByTimeAsync(500)
    box.api.researchAllowed = false

    // The next connection reads the partner's site.
    document.body.replaceChildren()
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    expect(fact()).toBe('Paused. A partner controls this home.')
    expect(toggle().checked).toBe(true)
    expect(toggle().disabled).toBe(false)

    toggle().click()
    await vi.advanceTimersByTimeAsync(10)
    buttonSaying(/^Stop sharing$/)!.click()
    await vi.advanceTimersByTimeAsync(500)
    expect(box.api.research.sharing).toBe(false)
    expect(fact()).toBe('Off. A partner controls this home.')
    expect(toggle().disabled, 'a partner site was turned back on').toBe(true)
  })

  it('takes the switch back on during the confirm as a cancel', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)
    toggle().click()
    await vi.advanceTimersByTimeAsync(500)

    toggle().click()
    await vi.advanceTimersByTimeAsync(10)
    toggle().click()
    await vi.advanceTimersByTimeAsync(500)

    expect(toggle().checked).toBe(true)
    expect(text()).not.toMatch(/Stop sharing\?/)
    expect(box.api.research.answers).toEqual([{ sharing: true }])
  })

  it('shows a viewer nothing', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now(), role: ROLE_VIEWER })
    render(ResearchShareGroup, { props: { site: open(box) } })
    await vi.advanceTimersByTimeAsync(500)

    expect(text()).toBe('')
  })
})

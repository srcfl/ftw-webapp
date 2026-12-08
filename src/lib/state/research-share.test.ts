/* Sharing with research: when the ask shows, when Settings shows the switch,
 * the one fact line, what the stop confirm says, and what the app sends the
 * box. Against the simulated box where a round trip matters, and against a
 * box that answers by hand where the case is one a simulator does not have. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoopbackCarrier } from '$lib/carrier/loopback'
import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
import { ROLE_VIEWER, type ApiReq } from '$lib/protocol/messages'
import { ApiError } from '$lib/protocol/session'
import { SimBox } from '$lib/sim/box'
import { BoxApiError } from './box-api'
import {
  RESEARCH_URL,
  RESEARCH_WORDS,
  askShown,
  readShare,
  researchShare,
  rowShown,
  factLine,
  stopConfirm,
  type ResearchShare,
} from './research-share.svelte'
import { SiteStore } from './site.svelte'

const ID = '0f3c9a2b7d1e4f6a8b5c3d2e1f0a9b8c'

function share(over: Partial<ResearchShare> = {}): ResearchShare {
  return {
    sharing: false,
    allowed: true,
    asked: false,
    sentDays: 0,
    deletesPending: 0,
    stopDeletes: false,
    researchId: null,
    ...over,
  }
}

describe('the ask', () => {
  it('shows an owner whose box may share, is not sharing and was never answered', () => {
    expect(askShown(share(), true)).toBe(true)
  })

  it('shows nobody else', () => {
    expect(askShown(share(), false), 'a viewer').toBe(false)
    expect(askShown(null, true), 'a box without the route').toBe(false)
    expect(askShown(share({ allowed: false }), true), 'a partner controls the site').toBe(false)
    expect(askShown(share({ sharing: true }), true), 'already sharing').toBe(false)
    expect(askShown(share({ asked: true }), true), 'answered before').toBe(false)
    expect(askShown(share({ asked: null }), true), 'a box that cannot say it asked').toBe(false)
  })
})

describe('the Settings row', () => {
  it('shows an owner on a box that answered, partner or not', () => {
    expect(rowShown(share(), true)).toBe(true)
    expect(rowShown(share({ allowed: false }), true)).toBe(true)
    expect(rowShown(share({ asked: true, sharing: true }), true)).toBe(true)
  })

  it('shows a viewer nothing, and nothing for a box without the route', () => {
    expect(rowShown(share(), false)).toBe(false)
    expect(rowShown(null, true)).toBe(false)
  })

  it("says on and how many days went, or off, in the iPhone's words", () => {
    expect(factLine(share())).toBe('Off.')
    expect(factLine(share({ sentDays: 9 }))).toBe('Off.')
    expect(factLine(share({ sharing: true }))).toBe('On. 0 days sent.')
    expect(factLine(share({ sharing: true, sentDays: 1 }))).toBe('On. 1 day sent.')
    expect(factLine(share({ sharing: true, sentDays: 42 }))).toBe('On. 42 days sent.')
  })

  it('says when a partner holds it, and while the sent days are being deleted', () => {
    expect(factLine(share({ sharing: true, allowed: false, sentDays: 9 }))).toBe('Paused. A partner controls this home.')
    expect(factLine(share({ deletesPending: 1 }))).toBe('Off. Deleting what was sent…')
    expect(factLine(share({ allowed: false }))).toBe('Off. A partner controls this home.')
    // Deleting comes first, as on the iPhone: it is what is happening now.
    expect(factLine(share({ allowed: false, deletesPending: 2 }))).toBe('Off. Deleting what was sent…')
  })
})

describe("the box's answer", () => {
  it('reads the fields the app uses', () => {
    expect(
      readShare({
        sharing: true,
        allowed: true,
        asked: true,
        research_id: ID,
        endpoint: 'https://research.ftw.energy',
        sent_episodes: 12,
        backfill_done: false,
        deletes_pending: 2,
        stop_deletes: false,
      })
    ).toEqual({
      sharing: true,
      allowed: true,
      asked: true,
      sentDays: 12,
      deletesPending: 2,
      stopDeletes: false,
      researchId: ID,
    })
  })

  it('takes a missing asked as not knowing, and a bad count as none', () => {
    expect(readShare({ sharing: false, allowed: true, sent_episodes: -3 })).toEqual({
      sharing: false,
      allowed: true,
      asked: null,
      sentDays: 0,
      deletesPending: 0,
      stopDeletes: true,
      researchId: null,
    })
  })

  it('takes a box that does not say what stopping does as one that deletes', () => {
    const base = { sharing: true, allowed: true }
    expect(readShare(base)?.stopDeletes, 'a box from before the field').toBe(true)
    expect(readShare({ ...base, stop_deletes: 'no' })?.stopDeletes).toBe(true)
    expect(readShare({ ...base, stop_deletes: null })?.stopDeletes).toBe(true)
    expect(readShare({ ...base, stop_deletes: true })?.stopDeletes).toBe(true)
    expect(readShare({ ...base, stop_deletes: false })?.stopDeletes).toBe(false)
  })

  it('keeps only an id of 32 hex digits', () => {
    const base = { sharing: true, allowed: true }
    expect(readShare({ ...base, research_id: ID })?.researchId).toBe(ID)
    for (const bad of ['abc', ID.slice(1), ID + '0', ID.toUpperCase(), 'g'.repeat(32), ` ${ID}`, 42, null]) {
      expect(readShare({ ...base, research_id: bad })?.researchId, String(bad)).toBeNull()
    }
  })

  it('refuses what is not that answer', () => {
    expect(readShare(null)).toBeNull()
    expect(readShare('on')).toBeNull()
    expect(readShare({ sharing: 'yes', allowed: true })).toBeNull()
    expect(readShare({ sharing: true })).toBeNull()
  })
})

describe('the stop confirm', () => {
  it('keeps the old words on a box that deletes what it sent', () => {
    expect(stopConfirm(share({ sharing: true, stopDeletes: true, researchId: ID }))).toEqual({
      title: 'Stop sharing and delete everything this box has sent?',
      message: null,
      button: 'Stop and delete',
    })
  })

  it('says the days stay and gives the id to email, on any other box', () => {
    expect(stopConfirm(share({ sharing: true, researchId: ID }))).toEqual({
      title: 'Stop sharing?',
      message: `Days already sent stay with research. To have them deleted, email this id to support@sourceful.energy: ${ID}. Note it first, because the box forgets it when you stop.`,
      button: 'Stop sharing',
    })
  })

  it('says only that the days stay when the box sent no id', () => {
    expect(stopConfirm(share({ sharing: true }))).toEqual({
      title: 'Stop sharing?',
      message: 'Days already sent stay with research.',
      button: 'Stop sharing',
    })
  })
})

describe('the words', () => {
  it("are the iPhone app's", () => {
    expect(RESEARCH_WORDS.title).toBe('Help FTW plan better')
    expect(RESEARCH_WORDS.body).toBe(
      "Share your home's energy data with FTW research. It trains better forecasts and plans for every home. We'd really appreciate it."
    )
    expect(RESEARCH_WORDS.share).toBe('Share')
    expect(RESEARCH_WORDS.notNow).toBe('Not now')
    expect(RESEARCH_WORDS.toggle).toBe('Share with research')
    expect(RESEARCH_WORDS.confirm).toBe('Stop sharing and delete everything this box has sent?')
    expect(RESEARCH_WORDS.stop).toBe('Stop and delete')
    expect(RESEARCH_WORDS.confirmKeep).toBe('Stop sharing?')
    expect(RESEARCH_WORDS.stopKeep).toBe('Stop sharing')
    expect(RESEARCH_WORDS.researchId).toBe('Research id')
    expect(RESEARCH_URL).toBe('https://ftw.energy/privacy#research')
  })
})

/** A box that answers by hand: every request is kept, and `answer` decides. */
function handBox(answer: (req: ApiReq) => { status: number; json?: unknown } | ApiError) {
  const sent: { method: string; path: string; body: unknown }[] = []
  const site = {
    heardFromBox: true,
    canConfigure: true,
    session: { caps: new Set([CAP_API_PASSTHROUGH]), phase: 'streaming' },
    api: async (req: ApiReq) => {
      const body = req.body ? JSON.parse(new TextDecoder().decode(req.body)) : undefined
      sent.push({ method: req.method, path: req.path, body })
      const out = answer(req)
      if (out instanceof ApiError) throw out
      const bytes = out.json === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(out.json))
      return { status: out.status, headers: {}, body: bytes }
    },
  } as unknown as SiteStore
  return { site, sent }
}

const STATUS = { sharing: false, allowed: true, asked: false, endpoint: 'https://research.ftw.energy', sent_episodes: 0, backfill_done: false, deletes_pending: 0 }

describe('asking the box', () => {
  /** A box that keeps what it is told, as Core does: either answer marks it asked. */
  function keepingBox(start = STATUS) {
    let state: Record<string, unknown> = { ...start }
    const box = handBox((req) => {
      if (req.method === 'POST') {
        state = { ...state, sharing: JSON.parse(new TextDecoder().decode(req.body!)).sharing, asked: true }
      }
      return { status: 200, json: state }
    })
    return { ...box, set: (over: Record<string, unknown>) => (state = { ...state, ...over }) }
  }

  it('posts {"sharing": true} for Share and {"sharing": false} for Not now', async () => {
    const yes = keepingBox()
    const share = researchShare(yes.site)
    await share.load()
    expect(share.askShown).toBe(true)
    await share.answer(true)
    expect(yes.sent).toEqual([
      { method: 'GET', path: '/api/research/share', body: undefined },
      { method: 'POST', path: '/api/research/share', body: { sharing: true } },
    ])
    expect(share.share).toEqual({
      sharing: true,
      allowed: true,
      asked: true,
      sentDays: 0,
      deletesPending: 0,
      stopDeletes: true,
      researchId: null,
    })
    expect(share.askShown).toBe(false)

    const no = keepingBox()
    const decline = researchShare(no.site)
    await decline.load()
    await decline.decline()
    expect(no.sent).toEqual([
      { method: 'GET', path: '/api/research/share', body: undefined },
      // Not now reads the box again before it says no.
      { method: 'GET', path: '/api/research/share', body: undefined },
      { method: 'POST', path: '/api/research/share', body: { sharing: false } },
    ])
    expect(decline.share).toEqual({
      sharing: false,
      allowed: true,
      asked: true,
      sentDays: 0,
      deletesPending: 0,
      stopDeletes: true,
      researchId: null,
    })
    expect(decline.askShown).toBe(false)
  })

  it('never turns off sharing the owner turned on elsewhere while the card was open', async () => {
    const box = keepingBox()
    const research = researchShare(box.site)
    await research.load()
    expect(research.askShown).toBe(true)

    // Another phone, or Settings on this one, said yes meanwhile.
    box.set({ sharing: true, asked: true })
    await research.decline()

    expect(box.sent.filter((r) => r.method === 'POST')).toEqual([])
    expect(research.share?.sharing).toBe(true)
    expect(research.askShown).toBe(false)
  })

  it('posts nothing on Not now once another phone answered', async () => {
    const box = keepingBox()
    const research = researchShare(box.site)
    await research.load()
    box.set({ asked: true })
    await research.decline()
    expect(box.sent.filter((r) => r.method === 'POST')).toEqual([])
    expect(research.askShown).toBe(false)
  })

  it('says nothing to the box when Not now cannot read it first', async () => {
    let reads = 0
    const { site, sent } = handBox(() => (++reads === 1 ? { status: 200, json: STATUS } : { status: 503, json: { error: 'starting' } }))
    const research = researchShare(site)
    await research.load()

    const refused = await research.decline().catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(BoxApiError)
    expect(sent.filter((r) => r.method === 'POST')).toEqual([])
    expect(research.askShown, 'an unsent answer is no answer').toBe(true)
    expect(research.busy).toBe(false)
  })

  it('draws nothing for a box without the route', async () => {
    for (const missing of [
      () => ({ status: 404, json: { error: 'not found' } }),
      () => new ApiError({ code: 'E_UNKNOWN_OP', retryable: false, args: {} }),
    ]) {
      const { site } = handBox(missing)
      const research = researchShare(site)
      await research.load()
      expect(research.share).toBeNull()
      expect(research.askShown).toBe(false)
      expect(research.rowShown).toBe(false)
    }
  })

  it('keeps the state and says what happened when the box refuses an answer', async () => {
    const { site } = handBox((req) =>
      req.method === 'POST' ? { status: 500, json: { error: 'disk full' } } : { status: 200, json: STATUS }
    )
    const research = researchShare(site)
    await research.load()

    const refused = await research.answer(true).catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(BoxApiError)
    expect((refused as BoxApiError).help).toBe('Something went wrong on your box. Nothing has changed.')
    expect(research.share).toEqual({
      sharing: false,
      allowed: true,
      asked: false,
      sentDays: 0,
      deletesPending: 0,
      stopDeletes: true,
      researchId: null,
    })
    expect(research.askShown, 'a refused answer is no answer').toBe(true)
    expect(research.busy).toBe(false)
  })

  it('asks nothing for a viewer', async () => {
    const { site, sent } = handBox(() => ({ status: 200, json: STATUS }))
    ;(site as unknown as { canConfigure: boolean }).canConfigure = false
    await researchShare(site).load()
    expect(sent).toEqual([])
  })
})

describe('against the simulated box', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  async function streaming(box: SimBox): Promise<SiteStore> {
    const site = new SiteStore('test')
    site.connect(new LoopbackCarrier(box, { latencyMs: 0 }))
    for (let i = 0; i < 100 && site.session.phase !== 'streaming'; i++) {
      await vi.advanceTimersByTimeAsync(10)
    }
    expect(site.session.phase).toBe('streaming')
    return site
  }

  /** Run a call beside the fake clock until it lands. */
  async function landed<T>(call: Promise<T>): Promise<T> {
    let done = false
    const out = call.finally(() => (done = true))
    for (let i = 0; i < 500 && !done; i++) await vi.advanceTimersByTimeAsync(10)
    return out
  }

  it("takes the owner's yes without a passkey, and never asks again", async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now() })
    const site = await streaming(box)
    const research = researchShare(site)

    await landed(research.load())
    expect(research.askShown).toBe(true)

    await landed(research.answer(true))
    expect(box.api.research).toMatchObject({ sharing: true, asked: true, answers: [{ sharing: true }] })

    // A later phone reads the box: sharing, asked, and the days it sent.
    const next = await streaming(box)
    const later = researchShare(next)
    await landed(later.load())
    expect(later.askShown).toBe(false)
    expect(later.rowShown).toBe(true)
    expect(factLine(later.share!)).toBe('On. 14 days sent.')
    expect(later.share!.researchId).toMatch(/^[0-9a-f]{32}$/)
    expect(later.share!.stopDeletes, 'a box that began sharing now keeps the days sent').toBe(false)

    // Stopping keeps what was sent: nothing is left to delete.
    await landed(later.answer(false))
    expect(later.share).toMatchObject({ sharing: false, deletesPending: 0, researchId: null })
    expect(factLine(later.share!)).toBe('Off.')
    site.destroy()
    next.destroy()
  })

  it('refuses a viewer who posts anyway', async () => {
    vi.useFakeTimers()
    const box = new SimBox({ now: () => Date.now(), role: ROLE_VIEWER })
    const site = await streaming(box)
    const refused = await landed(researchShare(site).answer(true).catch((err: unknown) => err))
    expect(refused).toBeInstanceOf(BoxApiError)
    expect((refused as BoxApiError).help).toBe('Only the owner of this home can change that.')
    expect(box.api.research.sharing).toBe(false)
    site.destroy()
  })
})

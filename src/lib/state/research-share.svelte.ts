/* Sharing this home's energy days with FTW research.
 *
 * Off until the owner says yes. The box keeps the answer, and either answer
 * marks the home as asked, so the card at the top of Now comes once and
 * never again; the switch in Settings stays. A free choice: nothing ticked
 * beforehand, two buttons of equal weight, no second ask (Fredrik, 1 Dec
 * 2026). The words and the rule are the iPhone app's (srcfl/ftw-app).
 *
 * Owner only. A partner who controls the site answers `allowed: false`: no
 * ask, and the switch cannot be turned on. A box without the route draws
 * nothing.
 */

import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
import { callBox } from './box-api'
import type { SiteStore } from './site.svelte'

export const RESEARCH_WORDS = {
  title: 'Help FTW plan better',
  body: "Share your home's energy data with FTW research. It trains better forecasts and plans for every home. We'd really appreciate it.",
  share: 'Share',
  notNow: 'Not now',
  whatGoes: 'What goes',
  toggle: 'Share with research',
  confirm: 'Stop sharing and delete everything this box has sent?',
  stop: 'Stop and delete',
  cancel: 'Cancel',
} as const

/** The privacy page's section on research, as the iPhone links it. */
export const RESEARCH_URL = 'https://ftw.energy/privacy#research'

const PATH = '/api/research/share'

/** What the box says about sharing, as far as this app reads it. */
export interface ResearchShare {
  sharing: boolean
  /** False while a partner controls the site. */
  allowed: boolean
  /** Null from a box that does not say: it is never asked. */
  asked: boolean | null
  /** Days sent; the box sends one episode per day. */
  sentDays: number
  /** Deletions of what was sent, still to reach the receiver. */
  deletesPending: number
}

/** The box's answer, or null when it is not the answer this app knows. */
export function readShare(raw: unknown): ResearchShare | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r['sharing'] !== 'boolean' || typeof r['allowed'] !== 'boolean') return null
  return {
    sharing: r['sharing'],
    allowed: r['allowed'],
    asked: typeof r['asked'] === 'boolean' ? r['asked'] : null,
    sentDays: count(r['sent_episodes']),
    deletesPending: count(r['deletes_pending']),
  }
}

/** A count from the box, or none when it sent no count. */
function count(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/**
 * The one-time ask: an owner, on a box that may share, is not sharing and
 * has never had an answer. A box that does not say whether it asked is not
 * asked, since nothing would stop the ask coming back.
 */
export function askShown(share: ResearchShare | null, owner: boolean): boolean {
  return owner && share !== null && share.allowed && !share.sharing && share.asked === false
}

/** The Settings row: an owner, on a box that answered. */
export function rowShown(share: ResearchShare | null, owner: boolean): boolean {
  return owner && share !== null
}

/** The row's one fact, in the iPhone's words and order (`ResearchShare.fact`). */
export function factLine(share: ResearchShare): string {
  if (share.sharing) {
    if (!share.allowed) return 'Paused. A partner controls this home.'
    return share.sentDays === 1 ? 'On. 1 day sent.' : `On. ${share.sentDays} days sent.`
  }
  if (share.deletesPending > 0) return 'Off. Deleting what was sent…'
  return share.allowed ? 'Off.' : 'Off. A partner controls this home.'
}

/** One home's sharing, read by the ask and by Settings alike. */
export class ResearchShareState {
  share = $state<ResearchShare | null>(null)
  /** An answer is on its way to the box. */
  busy = $state(false)
  /** This phone answered: the ask goes at once, whatever a slower read says. */
  #answered = $state(false)
  /** Bumped by each answer, so a read that started before it is dropped. */
  #turn = 0
  #reading: Promise<void> | null = null

  constructor(readonly site: SiteStore) {}

  get owner(): boolean {
    return this.site.heardFromBox && this.site.canConfigure
  }

  get askShown(): boolean {
    return !this.#answered && askShown(this.share, this.owner)
  }

  get rowShown(): boolean {
    return rowShown(this.share, this.owner)
  }

  /**
   * Ask the box. A viewer, and a box without the passthrough, ask nothing.
   * A failed read keeps what was known: a box without the route has said
   * nothing, so nothing is drawn.
   */
  load(): Promise<void> {
    if (!this.owner || !this.site.session.caps.has(CAP_API_PASSTHROUGH)) return Promise.resolve()
    const turn = this.#turn
    this.#reading ??= callBox<unknown>(this.site, { method: 'GET', path: PATH })
      .then((raw) => {
        if (turn === this.#turn) this.share = readShare(raw) ?? this.share
      })
      .catch(() => {})
      .finally(() => {
        this.#reading = null
      })
    return this.#reading
  }

  /**
   * Tell the box the owner's answer. Rejects with the box's sentence
   * (`BoxApiError.help`) and leaves the state as it was.
   */
  async answer(sharing: boolean): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await this.#post(sharing)
    } finally {
      this.busy = false
    }
  }

  /**
   * The ask's "Not now". The box is read first: a card left open must not
   * turn off sharing the owner turned on elsewhere since, nor answer a
   * question another phone already answered. Off is sent only to a box that
   * still has the question open.
   */
  async decline(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      const now = readShare(await callBox<unknown>(this.site, { method: 'GET', path: PATH }))
      if (now && (now.sharing || now.asked !== false)) {
        this.#turn++
        this.share = now
        this.#answered = true
        return
      }
      await this.#post(false)
    } finally {
      this.busy = false
    }
  }

  async #post(sharing: boolean): Promise<void> {
    const raw = await callBox<unknown>(this.site, { method: 'POST', path: PATH, body: { sharing } })
    this.#turn++
    const known = this.share
    this.share = readShare(raw) ?? (known && { ...known, sharing, asked: true })
    this.#answered = true
  }
}

const homes = new WeakMap<SiteStore, ResearchShareState>()

/** The sharing state for this home's store, made on first use. */
export function researchShare(site: SiteStore): ResearchShareState {
  let state = homes.get(site)
  if (!state) {
    state = new ResearchShareState(site)
    homes.set(site, state)
  }
  return state
}

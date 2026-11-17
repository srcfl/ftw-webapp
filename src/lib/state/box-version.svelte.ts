/* The box's version, and on a native box the button that installs a newer one.
 *
 * The version that runs comes from the box's hello, so it is known before any
 * read and changes the moment the box comes back on another one. An owner's
 * app also reads GET /api/version/check. A box that asks for a passkey first
 * (a Core from before srcfl/ftw#2027) gets a button that runs the ceremony and
 * then reads, so nothing prompts on sight.
 *
 * Only a native box updates itself (Fredrik, 16 Nov 2026: an update inside
 * Docker can go wrong). Core answers 503 "self-update disabled" on Docker and
 * Home Assistant, and this says who updates FTW there instead.
 *
 * An update is one POST /api/version/update, with the ceremony. The box then
 * downloads, checks and restarts on its own. No push reports that, so the app
 * reads the box's saved status every two seconds while the run lasts and the
 * session streams, as the box's own page does — the one poll in this app. The
 * restart drops the session, which comes back by itself; the status then says
 * how the run ended and the hello says what runs. Nothing here ever starts an
 * update on its own.
 *
 * The same rules as the iPhone app's BoxVersion (srcfl/ftw-app#198), in the
 * same words.
 */

import { ApiError } from '$lib/protocol/session'
import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
import { BoxApiError, callBox, refusalHelp, statusHelp } from './box-api'
import type { SiteStore } from './site.svelte'

/** What GET /api/version/check says. Only a native install answers it. */
export interface VersionCheck {
  current: string
  native: boolean
  latest: string
  /** The release's notes, as the box read them from GitHub. */
  notes: string
  notesUrl: string | null
  updateAvailable: boolean
  installReady: boolean
  fullBackupRequired: boolean
  /** A release that failed on this box: its first start did not reach
   * control, and the box went back. */
  lastFailed: string
  /** The box's last check for a newer release failed. */
  err: string
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

export function readCheck(json: unknown): VersionCheck {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const url = str(o['release_notes_url'])
  return {
    current: str(o['current']),
    native: o['native'] === true,
    latest: str(o['latest']),
    notes: str(o['release_body']),
    notesUrl: /^https:\/\//.test(url) ? url : null,
    updateAvailable: o['update_available'] === true,
    installReady: o['install_ready'] === true,
    fullBackupRequired: o['full_backup_required'] === true,
    lastFailed: str(o['last_failed']),
    err: str(o['err']),
  }
}

/**
 * What the version row offers, from one answer of the box. The same order as
 * the box's own page: nothing newer, a failed check, a change to stored data,
 * a box not ready, then the button.
 */
export type UpdateOffer =
  | { kind: 'current' }
  | { kind: 'update'; version: string }
  /** The newer version failed here before. Sent again only when the owner
   * asks, with `retry`. */
  | { kind: 'retry'; version: string }
  /** It changes stored data, which a native update cannot take yet. */
  | { kind: 'storedData'; version: string }
  /** The box's release slots are not ready, or it has no room. */
  | { kind: 'notReady'; version: string }
  | { kind: 'checkFailed' }

export function offerOf(c: VersionCheck): UpdateOffer {
  if (!c.updateAvailable || c.latest === '') return c.err ? { kind: 'checkFailed' } : { kind: 'current' }
  if (c.err) return { kind: 'checkFailed' }
  if (c.fullBackupRequired) return { kind: 'storedData', version: c.latest }
  if (!c.installReady) return { kind: 'notReady', version: c.latest }
  return c.lastFailed === c.latest ? { kind: 'retry', version: c.latest } : { kind: 'update', version: c.latest }
}

/** The version a tap would install, when the box takes one. */
export function offerTarget(o: UpdateOffer | null): string | null {
  return o && (o.kind === 'update' || o.kind === 'retry') ? o.version : null
}

/** The newer version the box knows, sendable or not. */
export function offerNewer(o: UpdateOffer | null): string | null {
  return o && 'version' in o ? o.version : null
}

/**
 * The box's saved record of its last update, GET /api/version/update/status.
 * It sits beside the release slots, so the Core that starts next serves how
 * the run ended.
 */
export interface UpdateStatus {
  state: string
  action: string
  target: string
  /** The run's name: when the box accepted it, as the box wrote it. */
  startedAt: string
  message: string
  step: number
  progressBytes: number
  totalBytes: number
}

export function readStatus(json: unknown): UpdateStatus {
  const o = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>
  const bytes = o['progress_unit'] === 'bytes'
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return {
    state: str(o['state']) || 'idle',
    action: str(o['action']),
    target: str(o['target']),
    startedAt: str(o['started_at']),
    message: str(o['message']),
    step: num(o['step']),
    progressBytes: bytes ? num(o['progress_current']) : 0,
    totalBytes: bytes ? num(o['progress_total']) : 0,
  }
}

export function inFlight(s: UpdateStatus | null): boolean {
  return s !== null && ['starting', 'pulling', 'checking', 'restarting'].includes(s.state)
}

export type Outcome = { kind: 'done' } | { kind: 'failed'; message: string }

/** The update this app follows. */
export interface Run {
  target: string
  /** What ran when the owner asked. */
  from: string
  startedAt: string | null
  /** The box's run before this one, to tell them apart while the accepted
   * reply is lost. */
  prior: string | null
  status: UpdateStatus | null
  /** The request is on its way and the box has not accepted it. */
  sending: boolean
  outcome: Outcome | null
}

/**
 * A status belongs to this run when the box named it so, or, with the
 * accepted reply lost, when it is newer than the run before.
 */
export function runMatches(status: UpdateStatus, run: Run): boolean {
  if (status.action !== '' && status.action !== 'update') return false
  if (run.startedAt !== null) return status.startedAt === run.startedAt
  return status.startedAt !== '' && status.startedAt !== (run.prior ?? '')
}

export type Mark = 'waiting' | 'now' | 'done' | 'failed'

export interface UpdateStep {
  n: number
  title: string
  detail: string | null
  mark: Mark
}

const STEP_TITLES = ['Download', 'Unpack and check', 'Start the new version']

/** The update's three steps, lit as the box reports them. */
export function updateSteps(status: UpdateStatus | null, outcome: Outcome | null): UpdateStep[] {
  const at = status?.step ?? 0
  return STEP_TITLES.map((title, i) => {
    const n = i + 1
    let mark: Mark = n < at ? 'done' : n === at ? 'now' : 'waiting'
    if (outcome?.kind === 'done') mark = 'done'
    if (outcome?.kind === 'failed') {
      if (n === Math.max(at, 1)) mark = 'failed'
      else if (n > at) mark = 'waiting'
    }
    const detail =
      n === 1 && status && status.totalBytes > 0 && mark === 'now'
        ? `${megabytes(status.progressBytes)} of ${megabytes(status.totalBytes)}`
        : null
    return { n, title, detail, mark }
  })
}

export function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`
}

/** One sentence for where the run is now. */
export function headline(run: Run, running: string | null, streaming: boolean): string {
  if (run.outcome?.kind === 'done') return `${running ?? run.target} runs on your box.`
  if (run.outcome?.kind === 'failed') {
    const now = running ?? run.from
    if (now !== '' && now !== run.target) return `${run.target} did not start, so your box went back to ${now}.`
    return `The update stopped. ${now} still runs.`
  }
  if (run.sending) return 'Asking your box…'
  if (!streaming) {
    return run.status?.state === 'restarting'
      ? 'Your box is restarting. This app reconnects by itself.'
      : 'Waiting for your box. This app reconnects by itself.'
  }
  switch (run.status?.state) {
    case 'pulling':
      return `Downloading ${run.target}…`
    case 'checking':
      return `Checking ${run.target}…`
    case 'restarting':
      return `Starting ${run.target}…`
    default:
      return 'Your box accepted the update.'
  }
}

/** What the row says under the version, for the offer. */
export function offerSentence(offer: UpdateOffer, running: string): string {
  switch (offer.kind) {
    case 'current':
      return 'FTW is up to date.'
    case 'update':
      return `Your box downloads it, checks it and restarts on it. If it does not start, your box goes back to ${running}.`
    case 'retry':
      return `${offer.version} did not start on your box before, so it went back to ${running}.`
    case 'storedData':
      return `${offer.version} changes how your box stores its data, which an update from here cannot do yet. ${running} stays installed.`
    case 'notReady':
      return "Your box is not ready to update itself. Check its installation and free space on the box's own page."
    case 'checkFailed':
      return 'Your box could not check for a newer version just now. It tries again by itself.'
  }
}

/** Who updates FTW, on a box that does not update itself. */
export type Host = { kind: 'homeAssistant'; version: string | null } | { kind: 'other' }

export function hostSentence(host: Host): string {
  return host.kind === 'homeAssistant'
    ? "Home Assistant installs FTW's updates on this box."
    : 'FTW does not update itself on this box. With Docker, change FTW_VERSION in .env and run docker compose up -d --build.'
}

export type NoteBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'item'; text: string }
  | { kind: 'paragraph'; text: string }

/** The release notes as headings, items and paragraphs, with the lines an
 * item was wrapped onto joined again. Text only: nothing in them is HTML. */
export function releaseBlocks(markdown: string): NoteBlock[] {
  const out: NoteBlock[] = []
  let open: NoteBlock | null = null
  const close = () => {
    if (open) out.push(open)
    open = null
  }
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') {
      close()
      continue
    }
    if (line.startsWith('#')) {
      close()
      const text = line.replace(/^#+/, '').trim()
      if (text) out.push({ kind: 'heading', text })
      continue
    }
    if (line.startsWith('- ') || line.startsWith('* ')) {
      close()
      open = { kind: 'item', text: line.slice(2) }
      continue
    }
    open = open ? { ...open, text: `${open.text} ${line}` } : { kind: 'paragraph', text: line }
  }
  close()
  return out
}

/**
 * A sentence cut where a version stands in it, so a view can keep each
 * version on one line without changing the characters someone may copy.
 */
export function versionPieces(text: string): { text: string; version: boolean }[] {
  const out: { text: string; version: boolean }[] = []
  let last = 0
  for (const m of text.matchAll(/\bv?\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+[0-9A-Za-z])?/g)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), version: false })
    out.push({ text: m[0], version: true })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), version: false })
  return out
}

export type Phase =
  /** Not read yet. */
  | { kind: 'unknown' }
  /** The box wants a passkey ceremony before it says. */
  | { kind: 'askFirst' }
  | { kind: 'native'; check: VersionCheck }
  /** Something else updates FTW on this box. */
  | { kind: 'host'; host: Host }
  /** A box without the version routes. */
  | { kind: 'oldBox' }

const FOLLOW_MS = 2_000
/** Reads of the box's status, with the session up, that show no run of
 * this request before it counts as one the box never started. The box
 * writes the run's status before it answers, so the first read after a
 * reconnect already shows it; three allow for a read that overtook it. */
const UNSEEN_READS = 3
/** The first wait before reading again after the box could not answer,
 * doubled each time up to the last. */
const RETRY_FIRST_MS = 5_000
const RETRY_LAST_MS = 60_000

export class BoxVersion {
  phase = $state.raw<Phase>({ kind: 'unknown' })
  run = $state.raw<Run | null>(null)
  /** The last read or request failed, with a sentence to show. */
  problem = $state<string | null>(null)
  /** A read with a ceremony, or the update request, is on its way. */
  busy = $state(false)

  #site: SiteStore
  #readAtMs: number | null = null
  #poll: ReturnType<typeof setTimeout> | null = null
  #generation = 0
  #loading = false
  #wasStreaming = false
  #stopped = false
  /** Status reads since the request that showed no run of it. */
  #unseen = 0
  #retry: ReturnType<typeof setTimeout> | null = null
  #retryMs = RETRY_FIRST_MS

  constructor(site: SiteStore) {
    this.#site = site
  }

  /** The version the box runs, from its hello. */
  get running(): string | null {
    return this.#site.session.box?.build || null
  }

  /** Only an owner, over a box that serves its own API. */
  get canChange(): boolean {
    return this.#site.canConfigure && this.#site.session.caps.has(CAP_API_PASSTHROUGH)
  }

  get streaming(): boolean {
    return this.#site.session.phase === 'streaming'
  }

  get offer(): UpdateOffer | null {
    return this.phase.kind === 'native' ? offerOf(this.phase.check) : null
  }

  /** The box is gone for the restart, or the session dropped mid-run. */
  get waitingForBox(): boolean {
    const run = this.run
    return run !== null && run.outcome === null && !run.sending && !this.streaming
  }

  get steps(): UpdateStep[] {
    return this.run ? updateSteps(this.run.status, this.run.outcome) : []
  }

  get headline(): string | null {
    return this.run ? headline(this.run, this.running, this.streaming) : null
  }

  // ---- Reading

  /** Read the check when the last answer is older than `maxAgeMs`, and follow
   * an update the box already runs. */
  async load(maxAgeMs = 0): Promise<void> {
    if (!this.canChange || !this.streaming || this.busy || this.#loading || this.phase.kind === 'askFirst') return
    if (this.#readAtMs !== null && this.phase.kind !== 'unknown' && Date.now() - this.#readAtMs < maxAgeMs) return
    this.#loading = true
    try {
      await this.#read(false)
      await this.#followRunning()
    } finally {
      this.#loading = false
    }
  }

  /** Follow an update the box already runs, from its page or another
   * phone, once the check says the box updates itself. */
  async #followRunning(): Promise<void> {
    if (this.run !== null || this.phase.kind !== 'native') return
    const status = await this.#status().catch(() => null)
    if (this.run === null && status && inFlight(status)) {
      this.run = { target: status.target, from: this.running ?? '', startedAt: status.startedAt, prior: null, status, sending: false, outcome: null }
      this.#follow()
    }
  }

  /** The box wants a passkey ceremony before it says: run it, then read. */
  async checkWithProof(): Promise<void> {
    if (!this.canChange || this.busy) return
    this.busy = true
    try {
      const { stepUp, stepUpHelp } = await import('$lib/identity/stepup')
      const outcome = await stepUp()
      if (outcome !== 'done') {
        this.problem = stepUpHelp(outcome)
        return
      }
      await this.#read(true)
      await this.#followRunning()
    } finally {
      this.busy = false
    }
  }

  async #read(proof: boolean): Promise<void> {
    try {
      const [status, json] = await this.#send('GET', '/api/version/check', undefined, proof)
      this.#readAtMs = Date.now()
      if (status >= 200 && status < 300) {
        const check = readCheck(json)
        this.phase = check.native ? { kind: 'native', check } : { kind: 'host', host: { kind: 'other' } }
        this.problem = null
      } else if (status === 503 && errorOf(json) === 'self-update disabled') {
        this.phase = { kind: 'host', host: await this.#host() }
        this.problem = null
      } else if (status === 404) {
        this.phase = { kind: 'oldBox' }
        this.problem = null
      } else {
        // Starting, or a handler that failed: read again in a while.
        this.#readAtMs = null
        this.problem = statusHelp(status, null)
        this.#retryLater()
        return
      }
      this.#answered()
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.detail.code === 'E_NEEDS_STEP_UP' && !proof) {
          this.phase = { kind: 'askFirst' }
          this.problem = null
        } else if (err.detail.code === 'E_UNKNOWN_OP') {
          this.phase = { kind: 'oldBox' }
          this.problem = null
        } else {
          this.problem = refusalHelp(err.detail.code, err.detail.args)
        }
        return
      }
      this.problem = "Your box didn't answer. Still trying."
      this.#retryLater()
    }
  }

  /** The box answered: the next failure waits the shortest time again. */
  #answered(): void {
    if (this.#retry !== null) clearTimeout(this.#retry)
    this.#retry = null
    this.#retryMs = RETRY_FIRST_MS
  }

  /** Read again once the box may answer, while the session streams; the
   * view reads anyway when the session comes back. */
  #retryLater(): void {
    if (this.#stopped || this.#retry !== null) return
    const wait = this.#retryMs
    this.#retryMs = Math.min(wait * 2, RETRY_LAST_MS)
    this.#retry = setTimeout(() => {
      this.#retry = null
      void this.load(0)
    }, wait)
  }

  /** Who updates FTW, on a box that does not update itself. */
  async #host(): Promise<Host> {
    try {
      const [status, json] = await this.#send('GET', '/api/components')
      const bundle = (json as { bundle?: { kind?: unknown; version?: unknown } } | null)?.bundle
      if (status >= 200 && status < 300 && bundle?.kind === 'home_assistant_addon') {
        return { kind: 'homeAssistant', version: typeof bundle.version === 'string' ? bundle.version : null }
      }
    } catch {
      // Docker, or a box that cannot say: the general sentence holds.
    }
    return { kind: 'other' }
  }

  async #status(): Promise<UpdateStatus | null> {
    const [status, json] = await this.#send('GET', '/api/version/update/status')
    return status >= 200 && status < 300 && json ? readStatus(json) : null
  }

  async #send(method: 'GET' | 'POST', path: string, body?: unknown, stepUp = false): Promise<[number, unknown]> {
    const res = await this.#site.api({
      method,
      path,
      ...(body === undefined ? {} : { body: new TextEncoder().encode(JSON.stringify(body)) }),
      ...(stepUp ? { stepUp: true } : {}),
    })
    if (res.body.length === 0) return [res.status, null]
    try {
      return [res.status, JSON.parse(new TextDecoder().decode(res.body))]
    } catch {
      return [res.status, null]
    }
  }

  // ---- Updating

  /** Install the newer version the box offers. The box asks for the
   * ceremony, then downloads, checks and restarts on its own; this follows. */
  async update(): Promise<void> {
    const offer = this.offer
    const target = offerTarget(offer)
    if (!this.canChange || this.busy || (this.run !== null && this.run.outcome === null) || !target) return
    this.busy = true
    this.problem = null
    this.#generation += 1
    this.#unseen = 0
    const from = this.running ?? ''
    this.run = { target, from, startedAt: null, prior: null, status: null, sending: true, outcome: null }
    try {
      // The box's run before this one, so the one this starts is told from
      // it. A run already under way, from the box's page or another phone, is
      // followed instead.
      let prior: UpdateStatus | null
      try {
        prior = await this.#status()
      } catch {
        this.run = null
        this.problem = "Your box didn't answer. Nothing has changed. Try again when the home is live."
        return
      }
      if (prior && inFlight(prior)) {
        this.run = { target: prior.target, from, startedAt: prior.startedAt, prior: null, status: prior, sending: false, outcome: null }
        this.#follow()
        return
      }
      const priorStartedAt = prior?.startedAt || null
      try {
        const answer = await callBox<{ started_at?: unknown; target?: unknown } | undefined>(this.#site, {
          method: 'POST',
          path: '/api/version/update',
          ...(offer?.kind === 'retry' ? { body: { retry: true } } : {}),
        })
        const accepted = typeof answer?.target === 'string' && answer.target !== '' ? answer.target : target
        this.run = {
          target: accepted,
          from,
          startedAt: typeof answer?.started_at === 'string' ? answer.started_at : null,
          prior: priorStartedAt,
          status: null,
          sending: false,
          outcome: null,
        }
        this.#follow()
      } catch (err) {
        if (err instanceof BoxApiError && err.code === 'E_NO_ANSWER') {
          // It may have reached the box. Follow the status; never send the
          // request twice.
          this.run = { target, from, startedAt: null, prior: priorStartedAt, status: null, sending: false, outcome: null }
          this.#follow()
          return
        }
        this.run = null
        if (!(err instanceof BoxApiError)) {
          this.problem = "That didn't work. Nothing on your box has changed."
          return
        }
        if (err.status === null) {
          // No ceremony, or a refusal that never reached the handler.
          this.problem = err.help
          return
        }
        if (err.status === 503) {
          // Only "self-update disabled" says something else updates FTW;
          // any other 503 is a native box whose API is starting. The check
          // tells the two apart.
          await this.#read(false)
          if (this.phase.kind !== 'host') this.problem = 'Your box is still starting. Nothing has changed. Try again in a moment.'
          return
        }
        // 409 or 502: read again, so the row says why from the box's own
        // state; a run that started meanwhile is followed.
        await this.#read(false)
        this.problem = 'Your box did not start the update. Nothing has changed.'
        const now = await this.#status().catch(() => null)
        if (now && inFlight(now)) {
          this.problem = null
          this.run = { target: now.target, from, startedAt: now.startedAt, prior: null, status: now, sending: false, outcome: null }
          this.#follow()
        }
      }
    } finally {
      this.busy = false
    }
  }

  /** Read the box's status again in two seconds, while the session streams. */
  #follow(): void {
    this.#cancel()
    const run = this.run
    if (this.#stopped || !run || run.outcome !== null || run.sending || !this.streaming) return
    const mine = this.#generation
    this.#poll = setTimeout(() => void this.#tick(mine), FOLLOW_MS)
  }

  async #tick(mine: number): Promise<void> {
    this.#poll = null
    if (this.#stopped || mine !== this.#generation || this.run?.outcome !== null || !this.streaming) return
    const read = await this.#status().catch(() => null)
    const run = this.run
    if (this.#stopped || mine !== this.#generation || !run || run.outcome !== null) return
    if (read && runMatches(read, run)) {
      const next: Run = { ...run, status: read }
      if (next.startedAt === null) {
        next.startedAt = read.startedAt
        if (read.target) next.target = read.target
      }
      if (read.state === 'done') next.outcome = { kind: 'done' }
      if (read.state === 'failed') next.outcome = { kind: 'failed', message: read.message }
      this.run = next
      if (next.outcome) {
        // What the box offers now: nothing newer, or a retry.
        await this.#read(false)
        return
      }
    } else if (read && run.startedAt === null && !run.sending && ++this.#unseen >= UNSEEN_READS) {
      // The box answers, and no run of this request is there: it never got
      // it, or refused it with the answer lost. Nothing is sent again; the
      // button is back for the owner to press.
      this.run = null
      await this.#read(false)
      if (mine === this.#generation && this.run === null) {
        this.problem = 'Your box did not start the update. Nothing has changed.'
      }
      return
    }
    this.#follow()
  }

  #cancel(): void {
    if (this.#poll !== null) clearTimeout(this.#poll)
    this.#poll = null
  }

  /**
   * The session dropped or came back. Back, the status is read at once: a
   * restart is over. The view calls this whenever the session's phase moves.
   */
  sessionMoved(): void {
    const streaming = this.streaming
    if (streaming === this.#wasStreaming) return
    this.#wasStreaming = streaming
    const run = this.run
    this.#cancel()
    if (!run || run.outcome !== null || run.sending || !streaming) return
    void this.#tick(this.#generation)
  }

  /** The view is gone: no more reads. */
  stop(): void {
    this.#stopped = true
    this.#cancel()
    if (this.#retry !== null) clearTimeout(this.#retry)
    this.#retry = null
  }
}

function errorOf(json: unknown): string | null {
  const e = (json as { error?: unknown } | null)?.error
  return typeof e === 'string' ? e : null
}

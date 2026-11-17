/* How the simulated box is installed, and what its updater knows.
 *
 * Core's /api/version/* routes as they answer (srcfl/ftw api_selfupdate.go).
 * A native box downloads, checks and restarts on the newer version; Docker
 * and Home Assistant answer 503, because something else updates FTW there.
 * The restart itself is the box's: it drops every session and comes back on
 * the new version, which the next hello names.
 */

export type SimInstall = 'native' | 'docker' | 'homeAssistant'

export interface SimAnswer {
  status: number
  body: unknown
}

/** Bring the box down for `offMs`, then start it with `boot`. */
export type SimRestart = (offMs: number, boot: () => void) => void

const DISABLED: SimAnswer = { status: 503, body: { error: 'self-update disabled' } }
const STARTING: SimAnswer = { status: 503, body: { error: 'the box is still starting' } }

export class SimUpdate {
  install: SimInstall = 'native'
  current = 'v0.164.0-beta.1'
  latest = 'v0.165.0-beta.1'
  notes = [
    '## Changes in this beta',
    '',
    '### Minor Changes',
    '',
    '- The web app and the phone app can update a native box with one button.',
    '',
    '### Patch Changes',
    '',
    '- The plan keeps the car’s goal when a cable comes out and goes back in',
    '  within a minute.',
    '- A charger that reports no phases is read as three-phase again.',
  ].join('\n')
  lastFailed = ''
  fullBackupRequired = false
  installReady = true
  /** A Core from before srcfl/ftw#2027: the check needs a passkey ceremony. */
  checkNeedsStepUp = false
  /** The new version does not reach its first control tick, and the box
   * goes back. Once: a retry starts. */
  failsToStart = false
  downloadMs = 3_000
  checkMs = 1_500
  /** How long Core takes to stop once it wrote "restarting". */
  shutdownMs = 3_000
  /** How long the box is away while it restarts. */
  restartMs = 4_000
  packageBytes = 31_400_000

  /** The saved record, as GET /api/version/update/status serves it. */
  record: Record<string, unknown> = { state: 'idle' }
  /** How many update requests the box accepted, for a test to look at. */
  accepted = 0
  /** How many more version requests answer a bare 503, as a route does in
   * the seconds after Core starts. Not "self-update disabled": the box is
   * native, just not ready to answer. */
  unavailable = 0

  #now: () => number

  constructor(now: () => number = () => Date.now()) {
    this.#now = now
  }

  get updateAvailable(): boolean {
    return this.latest !== '' && this.latest !== this.current
  }

  check(): SimAnswer {
    if (this.#notYet()) return STARTING
    if (this.install !== 'native') return DISABLED
    return {
      status: 200,
      body: {
        current: this.current,
        native: true,
        channel: 'beta',
        channels: ['beta', 'stable'],
        latest: this.latest,
        release_body: this.notes,
        release_notes_url: `https://github.com/srcfl/ftw/releases/tag/${this.latest}`,
        update_available: this.updateAvailable,
        install_ready: this.installReady,
        full_backup_required: this.fullBackupRequired,
        ...(this.lastFailed ? { last_failed: this.lastFailed } : {}),
        skipped: false,
      },
    }
  }

  statusAnswer(): SimAnswer {
    if (this.#notYet()) return STARTING
    if (this.install !== 'native') return DISABLED
    return { status: 200, body: this.record }
  }

  #notYet(): boolean {
    if (this.unavailable <= 0) return false
    this.unavailable -= 1
    return true
  }

  components(): SimAnswer {
    const body: Record<string, unknown> = { core: { version: this.current } }
    if (this.install === 'homeAssistant') {
      body['bundle'] = { kind: 'home_assistant_addon', version: this.current.replace(/^v/, '') }
    }
    return { status: 200, body }
  }

  /** The POST, refused as Core refuses it, or accepted with 202 and run. */
  start(body: { retry?: unknown } | null, restart: SimRestart): SimAnswer {
    if (this.#notYet()) return STARTING
    if (this.install !== 'native') return DISABLED
    if (!this.updateAvailable) {
      return { status: 409, body: { error: 'no newer native release is available on this channel' } }
    }
    if (this.lastFailed !== '' && this.lastFailed === this.latest && body?.retry !== true) {
      return {
        status: 409,
        body: { error: `${this.latest} failed on this box; send {"retry": true} to try it again` },
      }
    }
    if (this.fullBackupRequired) {
      return {
        status: 409,
        body: {
          error: `${this.latest} changes stored data, which a native update cannot take yet; ${this.current} stays installed`,
        },
      }
    }
    if (!this.installReady) {
      return { status: 502, body: { error: 'selfupdate: native release slot not ready' } }
    }
    if (['starting', 'pulling', 'checking', 'restarting'].includes(String(this.record['state']))) {
      return { status: 409, body: { error: 'update already in progress' } }
    }
    this.accepted += 1
    const target = this.latest
    const startedAt = new Date(this.#now()).toISOString()
    this.#write('starting', target, startedAt, 'starting update', 0)
    setTimeout(() => this.#download(target, startedAt, restart, 0), 300)
    return { status: 202, body: { status: 'started', action: 'update', target, started_at: startedAt } }
  }

  #download(target: string, startedAt: string, restart: SimRestart, ms: number): void {
    if (ms >= this.downloadMs) {
      this.#write('checking', target, startedAt, 'Unpacking and checking the release', 2)
      setTimeout(() => {
        this.#write('restarting', target, startedAt, 'Starting the new Core once', 3)
        setTimeout(() => restart(this.restartMs, () => this.#boot(target, startedAt)), this.shutdownMs)
      }, this.checkMs)
      return
    }
    const share = Math.min(1, ms / this.downloadMs)
    this.#write('pulling', target, startedAt, 'Downloading verified Core release', 1, this.packageBytes * share)
    setTimeout(() => this.#download(target, startedAt, restart, ms + 500), 500)
  }

  /** The Core that starts next finishes the record: the new version reached
   * control, or the launcher went back to the old one. */
  #boot(target: string, startedAt: string): void {
    if (this.failsToStart) {
      this.failsToStart = false
      this.lastFailed = target
      this.#write('failed', target, startedAt, 'New Core did not reach readiness; previous Core is running', 3)
      return
    }
    this.current = target
    this.lastFailed = ''
    this.#write('done', target, startedAt, `Core is ready on ${target}`, 3)
  }

  #write(state: string, target: string, startedAt: string, message: string, step: number, bytes?: number): void {
    this.record = {
      state,
      action: 'update',
      component: 'core',
      target,
      started_at: startedAt,
      message,
      step,
      total_steps: 3,
      ...(bytes === undefined
        ? {}
        : { progress_current: Math.round(bytes), progress_total: this.packageBytes, progress_unit: 'bytes' }),
    }
  }
}

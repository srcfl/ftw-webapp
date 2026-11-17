/* The version row's rules, without a box: what it offers, how a run reads,
 * and which status belongs to which run. The same cases as the iPhone app's
 * BoxVersionTests (srcfl/ftw-app#198). */

import { describe, it, expect } from 'vitest'
import {
  headline,
  megabytes,
  offerOf,
  offerSentence,
  readCheck,
  readStatus,
  releaseBlocks,
  runMatches,
  updateSteps,
  versionPieces,
  type Run,
} from './box-version.svelte'

const BASE = {
  current: 'v0.164.0-beta.1',
  native: true,
  latest: 'v0.165.0-beta.1',
  update_available: true,
  install_ready: true,
  full_backup_required: false,
}

function run(patch: Partial<Run> = {}): Run {
  return {
    target: 'v0.165.0-beta.1',
    from: 'v0.164.0-beta.1',
    startedAt: '2026-11-17T06:00:00.000Z',
    prior: null,
    status: null,
    sending: false,
    outcome: null,
    ...patch,
  }
}

describe('what the row offers', () => {
  it('follows the box page: nothing newer, a failed check, stored data, not ready, then the button', () => {
    expect(offerOf(readCheck({ ...BASE, update_available: false }))).toEqual({ kind: 'current' })
    expect(offerOf(readCheck({ ...BASE, update_available: false, err: 'GitHub 502' }))).toEqual({ kind: 'checkFailed' })
    expect(offerOf(readCheck({ ...BASE, err: 'GitHub 502' }))).toEqual({ kind: 'checkFailed' })
    expect(offerOf(readCheck({ ...BASE, full_backup_required: true, install_ready: false }))).toEqual({
      kind: 'storedData',
      version: 'v0.165.0-beta.1',
    })
    expect(offerOf(readCheck({ ...BASE, install_ready: false }))).toEqual({ kind: 'notReady', version: 'v0.165.0-beta.1' })
    expect(offerOf(readCheck({ ...BASE, last_failed: 'v0.165.0-beta.1' }))).toEqual({ kind: 'retry', version: 'v0.165.0-beta.1' })
    expect(offerOf(readCheck({ ...BASE, last_failed: 'v0.163.0' }))).toEqual({ kind: 'update', version: 'v0.165.0-beta.1' })
    expect(offerOf(readCheck(BASE))).toEqual({ kind: 'update', version: 'v0.165.0-beta.1' })
  })

  it('names the version that stays when the newer one cannot come', () => {
    const offer = offerOf(readCheck({ ...BASE, full_backup_required: true }))
    expect(offerSentence(offer, 'v0.164.0-beta.1')).toBe(
      'v0.165.0-beta.1 changes how your box stores its data, which an update from here cannot do yet. v0.164.0-beta.1 stays installed.'
    )
  })

  it('links release notes only over https', () => {
    expect(readCheck({ ...BASE, release_notes_url: 'javascript:alert(1)' }).notesUrl).toBeNull()
    expect(readCheck({ ...BASE, release_notes_url: 'https://github.com/srcfl/ftw/releases' }).notesUrl).toBe(
      'https://github.com/srcfl/ftw/releases'
    )
  })
})

describe('a run, step by step', () => {
  it('lights the steps as the box reports them, with the download in MB', () => {
    const pulling = readStatus({ state: 'pulling', step: 1, progress_current: 12_300_000, progress_total: 31_400_000, progress_unit: 'bytes' })
    expect(updateSteps(pulling, null).map((s) => s.mark)).toEqual(['now', 'waiting', 'waiting'])
    expect(updateSteps(pulling, null)[0]!.detail).toBe(`12.3 MB of 31.4 MB`)
    const checking = readStatus({ state: 'checking', step: 2 })
    expect(updateSteps(checking, null).map((s) => s.mark)).toEqual(['done', 'now', 'waiting'])
    expect(updateSteps(checking, { kind: 'done' }).map((s) => s.mark)).toEqual(['done', 'done', 'done'])
    expect(updateSteps(readStatus({ state: 'failed', step: 3 }), { kind: 'failed', message: 'x' }).map((s) => s.mark)).toEqual([
      'done',
      'done',
      'failed',
    ])
    expect(updateSteps(null, { kind: 'failed', message: 'x' }).map((s) => s.mark)).toEqual(['failed', 'waiting', 'waiting'])
  })

  it('says only what the box said about the restart', () => {
    const restarting = readStatus({ state: 'restarting', step: 3 })
    expect(headline(run({ status: restarting }), 'v0.164.0-beta.1', false)).toMatch(/restarting/)
    // The last poll before the box went saw "checking": the app does not
    // claim a restart it was not told about.
    const checking = readStatus({ state: 'checking', step: 2 })
    expect(headline(run({ status: checking }), 'v0.164.0-beta.1', false)).toMatch(/^Waiting for your box/)
    expect(headline(run({ status: checking }), 'v0.164.0-beta.1', true)).toBe('Checking v0.165.0-beta.1…')
    expect(headline(run({ sending: true }), null, true)).toBe('Asking your box…')
  })

  it('ends on what runs now', () => {
    expect(headline(run({ outcome: { kind: 'done' } }), 'v0.165.0-beta.1', true)).toBe('v0.165.0-beta.1 runs on your box.')
    expect(headline(run({ outcome: { kind: 'failed', message: 'x' } }), 'v0.164.0-beta.1', true)).toBe(
      'v0.165.0-beta.1 did not start, so your box went back to v0.164.0-beta.1.'
    )
    expect(headline(run({ outcome: { kind: 'failed', message: 'x' } }), 'v0.165.0-beta.1', true)).toBe(
      'The update stopped. v0.165.0-beta.1 still runs.'
    )
  })

  it('tells this run from the box’s run before it', () => {
    const named = run()
    expect(runMatches(readStatus({ action: 'update', started_at: named.startedAt }), named)).toBe(true)
    expect(runMatches(readStatus({ action: 'update', started_at: '2026-11-16T06:00:00Z' }), named)).toBe(false)
    expect(runMatches(readStatus({ action: 'rollback', started_at: named.startedAt }), named)).toBe(false)
    // The accepted reply was lost: anything newer than the run before is it.
    const lost = run({ startedAt: null, prior: '2026-11-16T06:00:00Z' })
    expect(runMatches(readStatus({ action: 'update', started_at: '2026-11-16T06:00:00Z' }), lost)).toBe(false)
    expect(runMatches(readStatus({ action: 'update', started_at: '2026-11-17T06:00:00Z' }), lost)).toBe(true)
    expect(runMatches(readStatus({ action: 'update', started_at: '' }), lost)).toBe(false)
  })
})

describe('words', () => {
  it('keeps a version whole without changing its characters', () => {
    const pieces = versionPieces('v0.165.0-beta.1 did not start, so your box went back to v0.164.0-beta.1.')
    expect(pieces.filter((p) => p.version).map((p) => p.text)).toEqual(['v0.165.0-beta.1', 'v0.164.0-beta.1'])
    expect(pieces.map((p) => p.text).join('')).toBe('v0.165.0-beta.1 did not start, so your box went back to v0.164.0-beta.1.')
    expect(versionPieces('Home Assistant app 0.164.0').at(-1)).toEqual({ text: '0.164.0', version: true })
  })

  it('reads release notes as headings, items and paragraphs, joining wrapped lines', () => {
    const blocks = releaseBlocks('## Changes\n\n### Minor\n\n- One button\n  for a native box.\n- Another\n\nA closing line\nthat wraps.')
    expect(blocks).toEqual([
      { kind: 'heading', text: 'Changes' },
      { kind: 'heading', text: 'Minor' },
      { kind: 'item', text: 'One button for a native box.' },
      { kind: 'item', text: 'Another' },
      { kind: 'paragraph', text: 'A closing line that wraps.' },
    ])
  })

  it('writes megabytes with one decimal', () => {
    expect(megabytes(31_400_000)).toBe('31.4 MB')
  })
})

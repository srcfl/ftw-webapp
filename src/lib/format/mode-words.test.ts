import { describe, expect, it } from 'vitest'
import { isPlan, modeHelp, modeLabel, modeName, receipt, refusal, styleFraction, styleStop } from './mode-words'

describe('a mode in words', () => {
  it('gives the registry keys the iPhone names, and a new mode the box label', () => {
    expect(modeName('self_consumption', 'Self (manual)')).toBe('Own use')
    expect(modeName('something_new', 'Something new')).toBe('Something new')
    expect(modeLabel('planner_passive_arbitrage', 'Passive arbitrage', 0.3)).toBe('Plan · Balanced')
    expect(modeLabel('planner_arbitrage', 'Arbitrage', null)).toBe('Plan, selling too')
    expect(modeLabel(null, null, null)).toBeNull()
  })

  it('says what a manual mode does without saying there is no plan', () => {
    expect(modeHelp({ key: 'idle', tooltip: 'box words' })).toBe('Every battery holds at 0 W. Fuse protection and car charging carry on.')
    expect(modeHelp({ key: 'planner_passive_arbitrage', tooltip: '' })).toBe('Charges when cheap, covers the home when dear, and never sells from the battery.')
    expect(modeHelp({ key: 'future', tooltip: 'The box says.' })).toBe('The box says.')
    expect(isPlan('planner_cheap') && !isPlan('charge') && !isPlan(null)).toBe(true)
  })
})

describe("the style's scale", () => {
  // The iPhone's ModeTests: the stops sit at even steps.
  it('has five stops at even steps', () => {
    expect(styleStop(0)).toBe(0)
    expect(styleStop(1)).toBe(4)
    expect(styleStop(0.6)).toBe(2)
    expect(styleStop(0.63)).toBe(3)
    expect(styleStop(-1)).toBe(0)
    expect(styleStop(Number.NaN)).toBe(2)
    expect(styleFraction(2)).toBe(0.5)
    expect(styleFraction(9)).toBe(1)
  })
})

describe('the receipt of a change', () => {
  const name = (key: string) => modeName(key)

  it('says sent, received, then what the box did', () => {
    const ask = { kind: 'mode', mode: 'self_consumption' } as const
    const sent = receipt({ ask, acked: false, result: null }, name, false)
    expect([sent.sent, sent.received, sent.done]).toEqual(['done', 'active', 'waiting'])
    expect(sent.text).toBe('Sending Own use to your box…')
    const got = receipt({ ask, acked: true, result: null }, name, false)
    expect([got.received, got.done]).toEqual(['done', 'active'])
    expect(got.text).toBe('Your box has it. Switching to Own use…')
    const done = receipt({ ask, acked: true, result: 'applied' }, name, false)
    expect(done.tone).toBe('done')
    expect(done.text).toBe('Your box now runs Own use.')
  })

  it('names the style and the sale it set', () => {
    expect(receipt({ ask: { kind: 'style', k: 0.6 }, acked: true, result: 'applied' }, name, false).text).toBe('The planning style is now Careful.')
    expect(receipt({ ask: { kind: 'export', on: true }, acked: true, result: 'applied' }, name, false).text).toBe('The battery may now sell when it pays.')
    expect(receipt({ ask: { kind: 'export', on: false }, acked: false, result: null }, name, false).text).toBe('Sending to your box…')
  })

  it('keeps a change taken and never confirmed apart from one that failed', () => {
    const ask = { kind: 'mode', mode: 'idle' } as const
    const doubt = receipt({ ask, acked: true, result: 'unconfirmed' }, name, true)
    expect([doubt.done, doubt.tone, doubt.text]).toEqual(['waiting', 'warning', 'Your box took it but has not confirmed it yet.'])
    // The box shows what was asked after all.
    expect(receipt({ ask, acked: true, result: 'unconfirmed' }, name, false).tone).toBe('done')
    const refused = receipt({ ask, acked: false, result: { refused: 'That did not reach your box. Try again.' } }, name, false)
    expect([refused.received, refused.done, refused.tone]).toEqual(['failed', 'failed', 'failed'])
  })

  it('says why the box refused in words, never a code', () => {
    expect(refusal('rejected', 'E_PRECONDITION')).toBe('Something changed at home while this was sending. Try again.')
    expect(refusal('rejected', 'E_SCOPE_DENIED')).toBe("Only the home's owner can change how it runs.")
    expect(refusal('expired', undefined)).toBe('That took too long to reach your box. Try again.')
    expect(refusal('rejected', 'E_WHATEVER')).toBe('Your box did not change the mode. Nothing else changed.')
  })
})

import { describe, expect, it } from 'vitest'
import { DRAWING_W, UNMEASURED_SLOTS, lit, marks, measures, receiptLine, receiptLog } from './receipt-log'

// The iPhone's ReceiptLogTests, case for case.
describe('the receipt log', () => {
  it('lights each slot on its own evidence, in whatever order it comes', () => {
    expect(marks(receiptLog()).map((m) => m.state)).toEqual(['lit', 'waiting', 'waiting', 'waiting'])
    const confirmedFirst = receiptLog({ accepted: true, confirmed: true })
    expect(marks(confirmedFirst).map((m) => m.state)).toEqual(['lit', 'lit', 'waiting', 'lit'])
    const all = receiptLog({ accepted: true, measured: true, confirmed: true })
    expect(marks(all).map((m) => m.state)).toEqual(['lit', 'lit', 'lit', 'lit'])
    expect(receiptLine(all)).toBe('SENT ▸ ACCEPTED ▸ MEASURED ▸ CONFIRMED')
  })

  it('gives the last slot to a refusal, never beside a confirmation', () => {
    const refused = receiptLog({ accepted: true, confirmed: true, refused: 'Plug the car in first.' })
    expect(marks(refused).at(-1)?.state).toBe('refused')
    expect(marks(refused).at(-1)?.text.trim()).toBe('REFUSED')
    expect(lit(refused, 'confirmed')).toBe(false)
    expect(receiptLine(refused)).toBe('SENT ▸ ACCEPTED ▸ MEASURED ▸ REFUSED')
  })

  it('reserves the last slot, so the line never changes width', () => {
    const a = marks(receiptLog({ confirmed: true })).at(-1)!.text
    const b = marks(receiptLog({ refused: 'no' })).at(-1)!.text
    expect(a.length).toBe(b.length)
    const width = (r: ReturnType<typeof receiptLog>) => marks(r).map((m) => m.text).join('').length
    expect(width(receiptLog())).toBe(width(receiptLog({ refused: 'no' })))
  })

  it('has no MEASURED for a level: lane 0 says nothing about it', () => {
    const level = receiptLog({ accepted: true, confirmed: true, slots: UNMEASURED_SLOTS })
    expect(receiptLine(level)).toBe('SENT ▸ ACCEPTED ▸ CONFIRMED')
    expect(marks(level).map((m) => m.state)).toEqual(['lit', 'lit', 'lit'])
    expect(receiptLine(receiptLog({ refused: 'Plug the car in first.', slots: UNMEASURED_SLOTS }))).toBe('SENT ▸ ACCEPTED ▸ REFUSED')
  })

  it('takes lane 0 as evidence only while live and above the beam threshold', () => {
    expect(DRAWING_W).toBe(42)
    expect(measures(43, true)).toBe(true)
    expect(measures(42, true)).toBe(false)
    expect(measures(7_000, false)).toBe(false)
    expect(measures(null, true)).toBe(false)
  })
})

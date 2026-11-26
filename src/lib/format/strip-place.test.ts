import { describe, expect, it } from 'vitest'
import {
  NOW_LAYOUT as L, STRIP_PLACE as P, dialPlace, nowIsPage, nowLayout, plotHeight, sideBySide, sideColumn, stripHeight, stripPlace,
  stripPlaceParts,
} from './strip-place'

/* The iPhone's NowLayoutTests and StripPlaceTests, case for case. */

const range = (from: number, to: number, by: number) => Array.from({ length: Math.floor((to - from) / by) + 1 }, (_, i) => from + i * by)
/** A node on the axis: the web ring's least with labels over and under it. */
const AXIS = 299

describe('nowLayout', () => {
  it('gives the flow its share of the room, centred', () => {
    // A small room: the floor, centred.
    expect(nowLayout(300).flow).toBe(232)
    // A middle room: 60 % of the room, then the ground past the air.
    const se = nowLayout(444)
    expect(se.flow).toBeGreaterThan(444 * 0.6)
    expect(se.flow).toBeCloseTo(444 - se.grow - 2 * L.air, 6)
    const pro = nowLayout(520)
    expect(pro.flow).toBeCloseTo(520 - pro.grow - 2 * L.air, 6)
    // A Pro Max reaches the cap: never more than 420 px.
    expect(nowLayout(731).flow).toBe(420)
    expect(nowLayout(2_000).flow).toBe(420)
    for (const room of [444, 731, 2_000, 300]) {
      const l = nowLayout(room)
      if (l.flow === L.maxFlow) continue
      const below = room - l.above - l.flow - l.grow
      expect(l.above).toBeCloseTo(below, 6)
    }
  })

  it('grows the price row with the ground the flow leaves', () => {
    expect(nowLayout(731).price).toBe(140)
    expect(nowLayout(444).price).toBeCloseTo((444 - 444 * 0.6) * 0.6, 6)
    expect(nowLayout(2_000).price).toBe(140)
    expect(nowLayout(300).price).toBeCloseTo((300 - 232) * 0.6, 6)
    expect(nowLayout(240).price).toBe(20)
    expect(nowLayout(240).grow).toBe(0)
  })

  it('fits every room, keeps the gap under the flow, and never asks the strip for more than it draws', () => {
    for (const room of range(232, 1_200, 7)) {
      const l = nowLayout(room)
      const below = room - l.above - l.flow - l.grow
      expect(below).toBeGreaterThanOrEqual(L.gap - 0.001)
      expect(l.above).toBeGreaterThanOrEqual(0)
      expect(l.flow).toBeGreaterThan(0)
      expect(l.price).toBeGreaterThanOrEqual(L.minPrice)
      expect(l.price).toBeLessThanOrEqual(L.maxPrice)
    }
  })

  it('gives the flow the ground past the air, up to its cap', () => {
    for (const room of range(232, 1_200, 7)) {
      const l = nowLayout(room)
      const below = room - l.above - l.flow - l.grow
      expect(l.above <= L.air + 0.001 || l.flow === L.maxFlow).toBe(true)
      expect(below <= L.air + 0.001 || l.flow === L.maxFlow).toBe(true)
      expect(l.flow >= Math.min(L.maxFlow, Math.max(L.minFlow, room * L.share)) - 0.001 || l.flow === room - L.gap).toBe(true)
    }
    expect(nowLayout(444).above).toBeCloseTo(L.air, 6)
    expect(nowLayout(300).flow).toBe(232)
    expect(nowLayout(731).flow).toBe(L.maxFlow)
  })

  it('keeps the gap in a small room, and nothing goes below zero', () => {
    expect(nowLayout(200).flow).toBe(200 - L.gap)
    expect(nowLayout(200).above).toBe(0)
    expect(nowLayout(240).above).toBe(0)
    expect(nowLayout(-5).flow).toBe(0)
    expect(nowLayout(-5).above).toBe(0)
    expect(nowLayout(-5).price).toBe(20)
  })

  it('gives a node on the axis more, within the room', () => {
    expect(nowLayout(400, AXIS).flow).toBe(Math.max(AXIS, 400 * 0.6))
    expect(nowLayout(2_000, AXIS).flow).toBe(Math.max(AXIS, 420))
    expect(nowLayout(250, AXIS).flow).toBe(250 - L.gap)
  })
})

describe('stripPlace', () => {
  /** The strip at its least on the iPhone the rule was checked on. */
  const strip = 457 / 3
  const car = 48

  it("holds the foot with Now's plan, and the flow is nowLayout's", () => {
    for (const column of range(150, 1_100, 13)) {
      for (const plan of [150, 218, 304]) {
        for (const least of [L.minFlow, AXIS]) {
          const p = stripPlace(column, plan, 0, least)
          const l = nowLayout(column - plan, least)
          expect(p.now).toEqual(l)
          expect(p.price).toBe(l.price)
          expect(p.planTop + p.planHeight).toBeCloseTo(column, 6)
          expect(p.planHeight).toBeCloseTo(plan + l.grow, 6)
          expect(p.top).toBe(p.planTop)
          expect(p.height).toBe(p.planHeight)
        }
      }
    }
  })

  it('gives the place Now has from the parts Plan knows', () => {
    for (const column of range(150, 1_100, 11)) {
      for (const c of [null, 48, 53]) {
        const over = c === null ? 0 : c + P.carGap
        const whole = stripPlace(column, strip + over)
        const parts = stripPlaceParts(column, strip, c)
        expect(parts.now).toEqual(whole.now)
        expect(parts.planTop).toBe(whole.planTop)
        expect(parts.planHeight).toBe(whole.planHeight)
        expect(parts.top).toBeCloseTo(whole.planTop + over, 6)
        expect(parts.top + parts.height).toBeCloseTo(column, 6)
        expect(parts.height).toBeCloseTo(strip + parts.now.grow, 6)
      }
    }
  })

  it("gives the iPhone's two phones the places its simulator drew", () => {
    const pro = stripPlaceParts(659, strip, car)
    expect(pro.top + 116).toBeCloseTo(536.907, 3)
    expect(pro.height).toBeCloseTo(238.093, 3)
    expect(pro.price).toBeCloseTo(105.76, 3)
    const e = stripPlaceParts(644, strip, car)
    expect(e.top + 101).toBeCloseTo(510.507, 3)
    expect(e.height).toBeCloseTo(234.493, 3)
    expect(e.price).toBeCloseTo(102.16, 3)
    expect(dialPlace(pro, 370, 12)?.side).toBe(P.mostDial)
    expect(dialPlace(e, 358, 12)?.side).toBe(P.mostDial)
  })

  it('gives the dial the room over the strip, centred, or none', () => {
    const inset = 12
    let some = 0
    let none = 0
    for (const column of range(150, 1_100, 7)) {
      for (const width of [280, 343, 358, 608]) {
        const p = stripPlaceParts(column, strip, car)
        const d = dialPlace(p, width, inset)
        if (!d) {
          expect(Math.min(P.mostDial, width, p.top - inset - P.dialGap)).toBeLessThan(P.leastDial)
          none++
          continue
        }
        some++
        expect(d.side).toBeGreaterThanOrEqual(P.leastDial)
        expect(d.side).toBeLessThanOrEqual(Math.min(P.mostDial, width))
        expect(d.y).toBeGreaterThanOrEqual(inset - 0.001)
        const above = d.y - inset
        const below = p.top - (d.y + d.side)
        expect(below).toBeGreaterThanOrEqual(P.dialGap - 0.001)
        expect(above).toBeCloseTo(below - P.dialGap, 6)
      }
    }
    expect(some).toBeGreaterThan(0)
    expect(none).toBeGreaterThan(0)
    // A narrow page: the width bounds the dial.
    expect(dialPlace(stripPlaceParts(900, strip, car), 300, inset)?.side).toBe(300)
  })
})

describe('the window', () => {
  it('stands Now side by side only wider than high by a fifth', () => {
    expect(sideBySide(402, 675)).toBe(false)
    expect(sideBySide(600, 500)).toBe(false)
    expect(sideBySide(1_180, 700)).toBe(true)
    // The windows this was reviewed in.
    expect(sideBySide(375, 812)).toBe(false)
    expect(sideBySide(1_280, 800)).toBe(true)
    expect(sideBySide(1_024, 768)).toBe(true)
    expect(sideBySide(1_180, 820)).toBe(true)
  })

  it('gives each of two columns half the page, never past the readable width', () => {
    expect(sideColumn(1_248)).toBe(612)
    expect(sideColumn(2_000)).toBe(P.readable)
    expect(sideColumn(0)).toBe(0)
  })

  it('makes Now a page only where the flow keeps its least room over the plan', () => {
    expect(nowIsPage(668, 252)).toBe(true)
    expect(nowIsPage(400, 252)).toBe(false)
    expect(nowIsPage(560, 252, AXIS)).toBe(true)
    expect(nowIsPage(540, 252, AXIS)).toBe(false)
  })
})

describe("the strip's height", () => {
  it('adds up as PlanStrip draws it, measured in a browser', () => {
    // The drawing at the old fixed price row, and at Now's least.
    expect(plotHeight(112)).toBe(153)
    expect(plotHeight(20)).toBe(61)
    // With the lanes' level row.
    expect(plotHeight(56, 50)).toBe(147)
    // Header, drawing, figures and the legend's line, 8 px apart.
    expect(stripHeight(112, true)).toBeCloseTo(21 + 8 + 153 + 8 + 62 + 8 + 14.3, 6)
    expect(stripHeight(20, false)).toBe(21 + 8 + 61 + 8 + 62)
  })
})

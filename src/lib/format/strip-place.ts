/* Where Now's parts go, and so where the plan's strip sits on Now and on
 * Plan. The iPhone's NowLayout and StripPlace, in CSS pixels.
 *
 * Now is one page that never scrolls: the plan block (the car's row where
 * the home has a car, then the strip) holds the foot of the column, and the
 * flow takes the room above. Plan works the same out from the same page and
 * the same home, and puts the dial in the room over the strip, so either tab
 * may open first and a switch between them leaves the strip where it was
 * (Hannes, 21 Nov 2026). A function of the page and the home's shape alone,
 * so nothing moves when data arrives.
 */

/** Now's layout of the room between the bar and the plan's least height. */
export const NOW_LAYOUT = {
  /** The flow's least and most height. */
  minFlow: 232,
  maxFlow: 420,
  /** The flow takes this share of the room. */
  share: 0.6,
  /** The least ground between the flow and the plan. */
  gap: 16,
  /** The strip's price row: its least and its most. */
  minPrice: 20,
  maxPrice: 140,
  /** The price row takes this share of the ground the flow leaves. */
  priceShare: 0.6,
  /** The most ground above the flow, and below it: past this the flow takes it. */
  air: 32,
} as const

export interface NowLayout {
  flow: number
  /** From the top of the room to the top of the flow. */
  above: number
  /** The height of the strip's price row. */
  price: number
  /** What the price row adds to the strip at its least. */
  grow: number
}

/**
 * Where the flow goes on Now, from the height there is: 60 % of the room
 * between the bar and the plan, from 232 px to 420 px, centred so the ground
 * above and below it match. The price row takes 60 % of the ground the flow
 * leaves, from 20 px to 140 px, so a day's prices read as a chart (xorath,
 * 20 Nov 2026). Then the flow takes the ground past 32 px above and below
 * it, up to its cap, so the ring grows into room that would stand empty
 * (Fredrik, 21 Nov 2026).
 *
 * - room: from the bar to the plan at its least, with a 20 px price row.
 * - least: the height the home's shape needs (`flowLeast`).
 */
export function nowLayout(room: number, least: number = NOW_LAYOUT.minFlow): NowLayout {
  const L = NOW_LAYOUT
  const free = Math.max(0, room)
  const share = Math.min(Math.max(0, free - L.gap), Math.max(least, Math.min(L.maxFlow, Math.max(L.minFlow, free * L.share))))
  const wanted = Math.min(L.maxPrice, Math.max(L.minPrice, (free - share) * L.priceShare))
  const price = L.minPrice + Math.max(0, Math.min(wanted - L.minPrice, free - share - L.gap))
  const flow = Math.max(share, Math.min(L.maxFlow, free - (price - L.minPrice) - 2 * L.air))
  const ground = free - flow - (price - L.minPrice)
  return { flow, above: Math.max(0, Math.min(ground / 2, ground - L.gap)), price, grow: price - L.minPrice }
}

export const STRIP_PLACE = {
  /** Under Now's plan, over the tab bar. */
  foot: 16,
  /** Between the car's row and the strip on Now. */
  carGap: 18,
  /** Wider than high by this much, and Now's flow and plan stand side by side. */
  wide: 1.2,
  /** The dial at its largest, and the least it may shrink to before the
   *  plan stacks it over the strip and scrolls instead. */
  mostDial: 340,
  leastDial: 200,
  /** The least ground between the dial and the strip. */
  dialGap: 16,
  /** Each of Now's columns at its widest, and the gap between two. */
  readable: 640,
  columnGap: 24,
} as const

/**
 * The strip's parts as PlanStrip lays them out, in CSS pixels: the header,
 * the lanes over the price row, the figures' reserved room and the legend's
 * line, 8 px apart. Now and Plan place the strip from these, so both put it
 * at the same height before it has drawn. Kept here, with no words, so Now's
 * first frame need not load the strip's rules.
 */
export const STRIP_PARTS = { head: 21, gap: 8, lanes: 25, under: 62, legend: 14.3 } as const

/** The drawing's height: the lanes, a level row, the price row and the hours. */
export function plotHeight(priceHeight: number, levelHeight = 0, axis = 10): number {
  return STRIP_PARTS.lanes + levelHeight + priceHeight + 3 + Math.ceil(axis * 1.25)
}

/** The whole strip's height, with the legend's line where it is asked for. */
export function stripHeight(priceHeight: number, legend: boolean): number {
  const p = STRIP_PARTS
  return p.head + p.gap + plotHeight(priceHeight) + p.gap + p.under + (legend ? p.gap + p.legend : 0)
}

/** Now's car row as NowCarRow draws it: two lines and its padding. Plan
 *  reserves the same over Now's strip where the home has a car. */
export const CAR_ROW = 52

export interface StripPlace {
  now: NowLayout
  /** From the top of the column to the top of Now's plan block. */
  planTop: number
  /** The plan block's height: its least, plus what the price row grows by. */
  planHeight: number
  /** From the top of the column to the top of the strip. */
  top: number
  /** The strip's height: its least, plus what the price row grows by. */
  height: number
  /** The height of the strip's price row. */
  price: number
}

/**
 * - column: from the bar to `foot` over the tab bar.
 * - plan: Now's plan block at its least, with a 20 px price row.
 * - carRow: the part of that block over the strip: the car's row and
 *   `carGap`, or none.
 * - least: the height the home's shape needs.
 */
export function stripPlace(column: number, plan: number, carRow = 0, least: number = NOW_LAYOUT.minFlow): StripPlace {
  const c = Math.max(0, column)
  const now = nowLayout(c - plan, least)
  const planHeight = plan + now.grow
  const planTop = c - planHeight
  return { now, planTop, planHeight, top: planTop + carRow, height: planHeight - carRow, price: now.price }
}

/** From the parts Plan knows: the strip at its least, and Now's car row
 *  where the home has a car. */
export function stripPlaceParts(column: number, strip: number, car: number | null, least: number = NOW_LAYOUT.minFlow): StripPlace {
  const over = car === null ? 0 : car + STRIP_PLACE.carGap
  return stripPlace(column, strip + over, over, least)
}

/** Now stands its flow and plan side by side in a window this shape. */
export function sideBySide(width: number, height: number): boolean {
  return width > height * STRIP_PLACE.wide
}

/** Now is a page only where the flow has its least room over the plan;
 *  zoomed text or a short window scrolls instead, as the iPhone's
 *  accessibility sizes do. */
export function nowIsPage(column: number, plan: number, least: number = NOW_LAYOUT.minFlow): boolean {
  return column - plan >= least
}

export interface DialPlace {
  side: number
  /** From the top of the column. */
  y: number
}

/**
 * The dial over the strip on Plan, whose content starts `inset` under the
 * bar: as large as the room allows, up to `mostDial` and the width, and
 * centred in that room, at least `dialGap` over the strip. Null where the
 * room holds less than `leastDial`: there the plan scrolls from the top.
 */
export function dialPlace(place: StripPlace, width: number, inset: number): DialPlace | null {
  const room = place.top - inset - STRIP_PLACE.dialGap
  const side = Math.min(STRIP_PLACE.mostDial, width, room)
  if (side < STRIP_PLACE.leastDial) return null
  return { side, y: inset + (room - side) / 2 }
}

/** One of Now's two columns in a wide window: as wide as half the page
 *  allows, never past `readable`. */
export function sideColumn(width: number): number {
  return Math.max(0, Math.min(STRIP_PLACE.readable, (width - STRIP_PLACE.columnGap) / 2))
}

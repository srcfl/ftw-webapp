/* A day, small: the shapes History's rows draw, midnight to midnight.
 *
 * Ported from the iPhone's DaySpark and PriceSpark (ftw-app, HistoryTab).
 * Across, everything is a share of the day, so a row of any width draws it
 * without measuring; down, it is pixels in a strip `height` tall. The line's
 * path is in a 1000-wide box the strip stretches to its width.
 */

import type { PriceDayBar } from '$lib/format/price-day'

export const SPARK_HEIGHT = 30
export const SPARK_WIDTH = 1000

/** A step of power: where in the day, and its watts as the node shows them. */
export interface SparkPoint {
  at: number
  w: number
}

/** A bar: across as shares of the day, down in pixels. */
export interface SparkBar {
  left: number
  width: number
  top: number
  height: number
  /** How strong its ink is, 0 to 1. */
  ink: number
}

export interface Spark {
  /** The hairline the shapes stand on, in pixels from the top. */
  base: number
  line: string
  body: string
  bars: SparkBar[]
}

const f = (n: number) => Math.round(n * 100) / 100

/**
 * Power over the day: a line with its body filled to the base, broken at a
 * hole. Two-way nodes draw from a middle line, giving below it.
 */
export function lineSpark(points: readonly (SparkPoint | null)[], twoWay: boolean, height = SPARK_HEIGHT): Spark {
  const base = twoWay ? height / 2 : height - 1
  const top = Math.max(200, ...points.map((p) => (p ? Math.abs(p.w) : 0)))
  const reach = twoWay ? height / 2 - 1 : height - 2
  let line = ''
  let body = ''
  let firstX = 0
  let lastX = 0
  let open = false
  const close = () => {
    if (!open) return
    body += `L${f(lastX)} ${f(base)}L${f(firstX)} ${f(base)}Z`
    open = false
  }
  for (const p of points) {
    if (!p) {
      close()
      continue
    }
    const x = p.at * SPARK_WIDTH
    const y = base - (p.w / top) * reach
    if (open) {
      line += `L${f(x)} ${f(y)}`
      body += `L${f(x)} ${f(y)}`
    } else {
      line += `M${f(x)} ${f(y)}`
      body += `M${f(x)} ${f(base)}L${f(x)} ${f(y)}`
      firstX = x
      open = true
    }
    lastX = x
  }
  close()
  return { base, line, body, bars: [] }
}

/** The car's hours as bars from the base, the fullest at the top. */
export function barSpark(
  hours: readonly { at: number; width: number; wh: number }[],
  height = SPARK_HEIGHT
): Spark {
  const base = height - 1
  const top = Math.max(1_000, ...hours.map((h) => h.wh))
  const bars = hours
    .filter((h) => h.wh > 0)
    .map((h) => {
      const tall = Math.max(1.5, ((height - 2) * h.wh) / top)
      return { left: h.at, width: h.width, top: base - tall, height: tall, ink: 0.85 }
    })
  return { base, line: '', body: '', bars }
}

const THIRD_INK = { cheap: 0.32, middle: 0.5, dear: 0.8 } as const

/**
 * The day's prices, a bar per slot in ink by its level. Below zero exists in
 * this market, so the bars hang from where nothing costs anything; a slot
 * with no price leaves a gap.
 */
export function priceSpark(bars: readonly PriceDayBar[], height = SPARK_HEIGHT): Spark {
  const lo = Math.min(0, ...bars.map((b) => b.minor))
  const hi = Math.max(0, ...bars.map((b) => b.minor))
  const reach = height - 2
  const base = hi > lo ? 1 + (reach * hi) / (hi - lo) : height - 1
  const span = hi - lo
  const out: SparkBar[] = []
  for (const b of bars) {
    if (b.minor === 0 || span <= 0) continue
    const tall = Math.max(1.5, (reach * Math.abs(b.minor)) / span)
    out.push({ left: b.at, width: b.width, top: b.minor > 0 ? base - tall : base, height: tall, ink: THIRD_INK[b.third] })
  }
  return { base, line: '', body: '', bars: out }
}

/** Nothing to draw yet: the hairline alone, where a line would stand. */
export function emptySpark(twoWay: boolean, height = SPARK_HEIGHT): Spark {
  return { base: twoWay ? height / 2 : height - 1, line: '', body: '', bars: [] }
}

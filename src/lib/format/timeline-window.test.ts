import { describe, expect, it } from 'vitest'
import { AHEAD_MS, HISTORY_MS, dayWindow, drawnWindow, following, moved, timeAt, todayWindow, windowLabel } from './timeline-window'
import { ZoneClock } from './zone-clock'

/* The iPhone's TimelineTests and PriceDayTests for the window the price view
 * moves, on Stockholm's clock. 25 October 2026 is the day its clock turns
 * back an hour. */

const clock = new ZoneClock('Europe/Stockholm')
const HOUR = 3_600_000

/** Stockholm's wall time in November 2026, an hour ahead of UTC. */
const local = (day: number, hour: number, minute = 0) => Date.UTC(2026, 10, day, hour - 1, minute)

describe('the window', () => {
  it('is a day behind on its own, and does not follow now', () => {
    const now = local(20, 14, 32)
    const yesterday = dayWindow(local(19, 9), now, clock)
    expect(yesterday.fromMs).toBe(local(19, 0))
    expect(yesterday.toMs).toBe(local(20, 0))
    expect(yesterday.isToday).toBe(false)
    expect(following(yesterday, now + HOUR, clock)).toEqual(yesterday)
    // The day now is in is today's window, which rolls at midnight.
    const today = dayWindow(now, now, clock)
    expect(today).toEqual(todayWindow(now, clock))
    expect(today.isToday).toBe(true)
    expect(following(today, local(21, 0, 1), clock).fromMs).toBe(local(21, 0))
  })

  it('keeps the long day whole on the day the clock turns', () => {
    const turn = Date.UTC(2026, 9, 25, 10)
    const day = todayWindow(turn, clock)
    expect(day.toMs - day.fromMs).toBe(25 * HOUR)
    expect(clock.label(day.fromMs)).toBe('00:00')
    expect(clock.label(day.toMs)).toBe('00:00')
  })

  /* The window the price chart already draws, as one a finger can move: a
   * chart that opened at the slot now is in does not jump as the move begins. */
  it('becomes one a finger can move', () => {
    const now = local(20, 14, 32)
    const drawn = drawnWindow(local(20, 14, 30), local(21, 14, 30), now)
    expect(drawn.toMs - drawn.fromMs).toBe(24 * HOUR)
    expect(drawn.nowFraction).not.toBeNull()
    // Dragged a quarter of the width to the right: six hours earlier, and the
    // time under the finger goes with it. Now is still in it, so it follows.
    const right = moved(drawn, 0.25, 0.5, now)
    expect(timeAt(right, 0.5)).toBe(timeAt(drawn, 0.25))
    expect(right.nowFraction).not.toBeNull()
    expect(following(right, now + HOUR, clock).fromMs).toBe(right.fromMs + HOUR)
    // A whole width back leaves now behind, and the window holds still.
    const back = moved(drawn, 0, 1, now)
    expect(back.toMs).toBe(drawn.fromMs)
    expect(back.nowFraction).toBeNull()
    expect(following(back, now + HOUR, clock)).toEqual(back)
    // Never past the reach the box is asked for.
    expect(moved(drawn, 1, 0, now).fromMs).toBe(now + AHEAD_MS - 24 * HOUR)
    expect(moved(drawn, 0, 10, now).fromMs).toBe(now - HISTORY_MS)
  })

  it('stays today only while a move leaves it where it was', () => {
    const now = local(20, 14, 32)
    const today = todayWindow(now, clock)
    expect(moved(today, 0.5, 0.5, now).isToday).toBe(true)
    expect(moved(today, 0.5, 0.6, now).isToday).toBe(false)
  })

  it('names itself', () => {
    const now = local(20, 14, 32)
    expect(windowLabel(todayWindow(now, clock), now, clock)).toBe('Today')
    expect(windowLabel(dayWindow(local(19, 9), now, clock), now, clock)).toBe('Yesterday')
    expect(windowLabel(dayWindow(local(21, 9), now, clock), now, clock)).toBe('Tomorrow')
    expect(windowLabel(dayWindow(local(18, 9), now, clock), now, clock)).toBe('Wed 18 Nov 00:00–24:00')
    expect(windowLabel(drawnWindow(local(19, 18), local(20, 6), now), now, clock)).toBe('Yesterday 18:00 – Today 06:00')
  })
})

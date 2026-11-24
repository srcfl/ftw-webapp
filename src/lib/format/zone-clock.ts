/* The household's clock, for times a person reads off the plan.
 *
 * The iPhone's `ZoneClock` and `Clock`: a wall time in one zone, the day it
 * falls on, and a quarter or an hour aligned to that wall rather than to UTC,
 * so a zone half an hour off still reads 00, 03, 06. No zone means this
 * device's own, which is what every other time in this app reads in.
 */

export interface Wall {
  /** Days since 1970-01-01 on this clock's calendar. */
  day: number
  hour: number
  minute: number
  /** "09:05", or "24:00" for an end at midnight. */
  hm: string
}

const formats = new Map<string, Intl.DateTimeFormat>()

function format(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? ''
  let f = formats.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    })
    formats.set(key, f)
  }
  return f
}

const pad = (n: number) => String(n).padStart(2, '0')

export class ZoneClock {
  readonly timeZone: string | undefined

  constructor(timeZone?: string | null) {
    let zone = timeZone ?? undefined
    if (zone) {
      try {
        format(zone)
      } catch {
        zone = undefined
      }
    }
    this.timeZone = zone
  }

  #parts(ms: number) {
    let y = 0, mo = 0, d = 0, h = 0, mi = 0, weekday = ''
    for (const p of format(this.timeZone).formatToParts(ms)) {
      switch (p.type) {
        case 'year': y = Number(p.value); break
        case 'month': mo = Number(p.value); break
        case 'day': d = Number(p.value); break
        case 'hour': h = Number(p.value) % 24; break
        case 'minute': mi = Number(p.value); break
        case 'weekday': weekday = p.value; break
      }
    }
    return { y, mo, d, h, mi, weekday }
  }

  /** How far this clock's wall is ahead of UTC at `ms`. */
  offsetMs(ms: number): number {
    const p = this.#parts(ms)
    const wall = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi)
    return wall - (ms - (((ms % 60_000) + 60_000) % 60_000))
  }

  /** The wall time at `ms`. An end at midnight is 24:00 of the day before. */
  wall(ms: number, asEnd = false): Wall {
    const p = this.#parts(ms)
    const day = Math.floor(Date.UTC(p.y, p.mo - 1, p.d) / 86_400_000)
    if (asEnd && p.h === 0 && p.mi === 0) return { day: day - 1, hour: 24, minute: 0, hm: '24:00' }
    return { day, hour: p.h, minute: p.mi, hm: `${pad(p.h)}:${pad(p.mi)}` }
  }

  /** "14:05". */
  label(ms: number): string {
    return this.wall(ms).hm
  }

  /** "Tue". */
  weekday(ms: number): string {
    return this.#parts(ms).weekday
  }

  minuteOfDay(ms: number): number {
    const w = this.wall(ms)
    return w.hour * 60 + w.minute
  }

  /** `ms` down to a whole `stepMs` on this clock's wall. */
  alignDown(ms: number, stepMs: number): number {
    const local = ms + this.offsetMs(ms)
    return ms - (((local % stepMs) + stepMs) % stepMs)
  }
}

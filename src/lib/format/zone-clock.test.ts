import { describe, expect, it } from 'vitest'
import { ZoneClock } from './zone-clock'

describe('ZoneClock', () => {
  const stockholm = new ZoneClock('Europe/Stockholm')

  it('reads the household’s wall, not the device’s', () => {
    // 18:15 UTC is 20:15 in Stockholm in October, before the clocks go back.
    const t = Date.UTC(2026, 9, 12, 18, 15)
    expect(stockholm.label(t)).toBe('20:15')
    expect(new ZoneClock('Europe/Helsinki').label(t)).toBe('21:15')
    expect(stockholm.weekday(t)).toBe('Mon')
    expect(stockholm.minuteOfDay(t)).toBe(20 * 60 + 15)
  })

  it('says an end at midnight as 24:00 of the day before', () => {
    const midnight = Date.UTC(2026, 9, 12, 22, 0)
    expect(stockholm.wall(midnight).hm).toBe('00:00')
    const end = stockholm.wall(midnight, true)
    expect(end.hm).toBe('24:00')
    expect(end.day).toBe(stockholm.wall(midnight - 1).day)
  })

  it('aligns to the wall in a zone half an hour off', () => {
    const kolkata = new ZoneClock('Asia/Kolkata')
    const t = Date.UTC(2026, 9, 12, 4, 50) // 10:20 in Kolkata
    expect(kolkata.label(kolkata.alignDown(t, 3_600_000))).toBe('10:00')
    expect(kolkata.label(kolkata.alignDown(t, 900_000))).toBe('10:15')
    expect(kolkata.label(kolkata.alignDown(t, 86_400_000))).toBe('00:00')
  })

  it('falls back to this device’s zone for a name it does not know', () => {
    expect(new ZoneClock('Nowhere/Bogus').timeZone).toBeUndefined()
    expect(new ZoneClock(null).timeZone).toBeUndefined()
  })
})

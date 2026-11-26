/* The owner's cars together: which car is on which charger, which charger
 * asks "Which car?", a visitor's plug-in, the list in the order the screens
 * show it, and the words for a choice and for a change to the list.
 *
 * The iPhone's CarsModel and CarText, as plain rules. A box that lists
 * `der.car` keeps each car apart from the charger (docs/cars.md in
 * srcfl/ftw); a charger names the car on it, or asks, or keeps a visitor.
 */

import { carLevel, carName, carOrigin, carSchedule, chargerStatus, goalLine, levelFigure, power, type Car } from './car'
import { carRefusal } from './car-command'
import { receiptLog, type ReceiptLog } from './receipt-log'
import type { Loadpoint } from './ev'
import type { CmdResult } from '$lib/protocol/messages'

// ---------- who is where ----------

/** The charger a car is plugged into, as the chargers last said. */
export function chargerOf(car: Car, points: readonly Loadpoint[]): Loadpoint | null {
  return points.find((lp) => lp.pluggedIn && lp.carId === car.id) ?? null
}

/** The car on a charger, when the box knows which. */
export function carOn(lp: Loadpoint, cars: readonly Car[]): Car | null {
  return lp.pluggedIn && lp.carId ? (cars.find((c) => c.id === lp.carId) ?? null) : null
}

/** The cars in the order the screens show them: each on a charger first, then the rest as the box lists them. */
export function orderedCars(cars: readonly Car[], points: readonly Loadpoint[]): Car[] {
  const on = cars.filter((c) => chargerOf(c, points) !== null)
  return [...on, ...cars.filter((c) => chargerOf(c, points) === null)]
}

/** The chargers that ask "Which car?": a car is plugged in and the box waits for a tap on this plug-in. */
export function askingChargers(points: readonly Loadpoint[]): Loadpoint[] {
  return points.filter((lp) => lp.pluggedIn && lp.carIdentifiedBy === 'asking' && !!lp.session)
}

/** The cars a tap may pick on a charger that asks, in the box's order. A car this phone has not read is left out. */
export function choicesFor(lp: Loadpoint, cars: readonly Car[]): Car[] {
  return (lp.choose ?? []).flatMap((id) => cars.find((c) => c.id === id) ?? [])
}

/** A plugged-in charger whose car the box cannot name: a visitor's, or one it still asks about. */
export function unnamed(lp: Loadpoint): boolean {
  return lp.pluggedIn && !lp.carId
}

/** The plugged-in chargers with a car the box cannot name and no longer asks about: a visitor's. */
export function visitorChargers(points: readonly Loadpoint[]): Loadpoint[] {
  return points.filter((lp) => unnamed(lp) && lp.carIdentifiedBy !== 'asking')
}

/**
 * The car whose level stands for "the car": the one on a charger, else the
 * first. Null while a plugged-in car is one the box cannot name, so a
 * visitor never shows another car's level.
 */
export function shownCar(cars: readonly Car[], points: readonly Loadpoint[]): Car | null {
  const plugged = points.find((lp) => lp.pluggedIn)
  if (plugged) return carOn(plugged, cars)
  return orderedCars(cars, points)[0] ?? null
}

/** A charger's name as the box gives it: its driver, capitalised. */
export function chargerName(lp: Loadpoint): string {
  const raw = lp.driverName || lp.id
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

/** "On Easee · 11 kW max": the charger the car is on, in one line. */
export function chargerLine(lp: Loadpoint): string {
  return lp.maxChargeW && lp.maxChargeW > 0 ? `On ${chargerName(lp)} · ${power(lp.maxChargeW)} max` : `On ${chargerName(lp)}`
}

/** How the box knew which car this is, when that is worth a line: a correction is shown, never silent. */
export function identified(lp: Loadpoint, cars: readonly Car[]): string | null {
  const was = lp.carCorrectedFrom ? cars.find((c) => c.id === lp.carCorrectedFrom) : null
  return was ? `FTW first took it for ${carName(was)}.` : null
}

// ---------- "Which car?" ----------

/** One answer to "Which car?", from the tap to the box's answer. `carId` is empty for "None of these". */
export interface Choice {
  carId: string
  acked: boolean
  result: null | { kind: 'applied' } | { kind: 'unconfirmed' } | { kind: 'refused'; why: string }
}

export type ChoiceTone = 'working' | 'done' | 'warning' | 'failed'

/** What the receipt under "Which car?" says. */
export function choiceText(c: Choice, cars: readonly Car[]): { text: string; tone: ChoiceTone } {
  switch (c.result?.kind) {
    case undefined: return { text: c.acked ? 'FTW received your choice.' : 'Sending your choice…', tone: 'working' }
    case 'applied': {
      if (!c.carId) return { text: "FTW now charges it as a visitor's car.", tone: 'done' }
      const car = cars.find((x) => x.id === c.carId)
      return { text: `FTW now plans for ${car ? carName(car) : 'Car'}.`, tone: 'done' }
    }
    case 'unconfirmed': return { text: 'FTW received it but has not confirmed the result yet.', tone: 'warning' }
    case 'refused': return { text: c.result.why, tone: 'failed' }
  }
}

/** SENT ▸ ACCEPTED ▸ CONFIRMED for a choice: lane 0 cannot show it done. */
export function choiceReceipt(c: Choice): ReceiptLog {
  return receiptLog({
    accepted: c.acked,
    confirmed: c.result?.kind === 'applied',
    refused: c.result?.kind === 'refused' ? c.result.why : null,
    slots: ['sent', 'accepted', 'confirmed'],
  })
}

// ---------- the list ----------

/** One change to the list: add, rename, size, sources or remove. */
export type Edit = { kind: 'saving' } | { kind: 'saved' } | { kind: 'removed' } | { kind: 'failed'; help: string }

/** The key a car being added is kept under, until it has an id the box took. */
export const NEW_CAR = 'new'

export function editText(e: Edit): string {
  switch (e.kind) {
    case 'saving': return 'Saving…'
    case 'saved': return 'Saved.'
    case 'removed': return 'Removed.'
    case 'failed': return e.help
  }
}

/** Why a change to the list did not happen. Only the owner keeps the list. */
export function listRefusal(r: CmdResult): string {
  return r.error?.code === 'E_SCOPE_DENIED' ? "Only the home's owner can change the cars." : carRefusal(r)
}

/** A new car's id, minted on this phone: 128 random bits as 32 lowercase hex digits, the same on every box its owner has. */
export function mintCarId(random: (bytes: Uint8Array) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  return [...random(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Whether an id is one a car can have. */
export function isCarId(id: string): boolean {
  return /^[0-9a-f]{32}$/.test(id)
}

/**
 * The level sources this box could bind to a car: each source the car has,
 * then each driver the box reports that no other car has and that is not a
 * charger.
 */
export function sourceChoices(car: Car, cars: readonly Car[], points: readonly Loadpoint[], boxSources: Iterable<string>): string[] {
  const taken = new Set([...cars.filter((c) => c.id !== car.id).flatMap((c) => c.sources), ...points.flatMap((lp) => (lp.driverName ? [lp.driverName] : []))])
  const others = [...boxSources].filter((s) => !taken.has(s) && !car.sources.includes(s)).sort()
  return [...car.sources, ...others]
}

/** A car's line in Settings › Cars: "72 % · from the car · 1 h ago · On Easee". */
export function carListLine(car: Car, points: readonly Loadpoint[], answeredAtMs: number, nowMs: number, zone?: string): string {
  const level = carLevel(car, answeredAtMs, nowMs)
  const lp = chargerOf(car, points)
  return [
    level ? `${levelFigure(level)} · ${carOrigin(car, level, nowMs, zone)}` : 'Level unknown',
    lp ? `On ${chargerName(lp)}` : 'Not plugged in',
  ].join(' · ')
}

// ---------- Now's row ----------

/** Now's car row on a box that keeps cars. The same shape as the charger's row. */
export interface CarsRow {
  title: string
  detail: string
  guessed: boolean
  plugged: boolean
  /** The charger it sits on, for the row's long-press menu; empty for a car that is away. */
  loadpointId: string
  /** Where a tap goes: the car's page, or the charger's for a plug-in with no car named. */
  href: string
}

/**
 * The car under Now's ring on a box that keeps cars: a charger that asks
 * which car is on it, else a visitor's car, else the car on a charger or the
 * first. Null with neither cars nor a plug-in to speak of.
 */
export function carsRow(cars: readonly Car[], points: readonly Loadpoint[], answeredAtMs: number, nowMs: number, zone?: string): CarsRow | null {
  const asking = askingChargers(points)[0]
  if (asking) {
    return { title: 'Which car?', detail: `On ${chargerName(asking)}`, guessed: true, plugged: true, loadpointId: asking.id, href: `#/car?charger=${encodeURIComponent(asking.id)}` }
  }
  const visitor = visitorChargers(points)[0]
  if (visitor) {
    return { title: "A visitor's car", detail: chargerStatus(visitor, [], zone), guessed: true, plugged: true, loadpointId: visitor.id, href: `#/car?charger=${encodeURIComponent(visitor.id)}` }
  }
  const car = orderedCars(cars, points)[0]
  if (!car) return null
  const level = carLevel(car, answeredAtMs, nowMs)
  const lp = chargerOf(car, points)
  return {
    title: car.goal ? `${carName(car)} · ${goalLine(carSchedule(car.goal))}` : carName(car),
    detail: level ? `${levelFigure(level)} · ${carOrigin(car, level, nowMs, zone)}` : 'Level unknown',
    guessed: level?.origin === 'assumed',
    plugged: lp !== null,
    loadpointId: lp?.id ?? '',
    href: `#/car?car=${encodeURIComponent(car.id)}`,
  }
}

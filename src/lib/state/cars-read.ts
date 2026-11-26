/* One read of the box's cars, for every screen that names them: the car
 * page, Now's car row and Settings › Cars. No timer asks the box; each
 * screen reads after hello and when a charger shows a car that moved. */

import { callBox } from './box-api'
import { toCar, type Car } from '$lib/format/car'
import type { Loadpoint } from '$lib/format/ev'
import type { SiteStore } from './site.svelte'

/** `GET /api/cars`, in the box's order. Rejects when the box did not answer. */
export async function readCars(site: SiteStore): Promise<Car[]> {
  const wire = await callBox<{ cars?: unknown[] }>(site, { method: 'GET', path: '/api/cars' })
  return (Array.isArray(wire?.cars) ? wire.cars : []).flatMap((c) => toCar(c) ?? [])
}

/**
 * What the chargers say about their cars, as one string: a car plugged in,
 * named, asked about, or its level moved. A new string is a reason to read
 * the list once; the same again is not.
 */
export function carNews(points: readonly Loadpoint[]): string {
  return points.map((lp) => `${lp.id} ${lp.pluggedIn} ${lp.carId ?? '-'} ${lp.carIdentifiedBy ?? '-'} ${lp.socPct ?? -1} ${lp.socSource}`).join('|')
}

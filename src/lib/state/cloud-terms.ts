/* The FTW Cloud terms, accepted once, at pairing.
 *
 * The iPhone app's rule, ported (srcfl/ftw-app, CloudGrant.swift). The line
 * under the pair action says pairing accepts the terms, and pairing is the
 * acceptance (Fredrik, 23 Nov 2026). Nobody is asked a second time, here or on
 * the box (28 Nov 2026). Statistics are part of the terms, with no choice of
 * their own.
 *
 * Pairing leaves this phone owing the box a grant. It pays it the first time
 * it reaches the box as the home's owner: the box's own answer, when the box
 * already runs FTW Cloud on these terms, else one POST /api/cloud/grant with
 * every Cloud scope and the policy. A box too old for these terms, one whose
 * Cloud scopes differ from this app's, or one that does not answer or refuses
 * keeps the grant owed until a later connection; nothing is sent again on the
 * same one. A viewer owes nothing: only an owner can grant the home's scope.
 */

import { CAP_API_PASSTHROUGH, CAP_CLOUD_LINK, CLOUD_SCOPES } from '$lib/protocol/contract'
import type { SiteStore } from './site.svelte'

/** The current FTW Cloud terms; the iPhone's `CloudConsent.policy`. */
export const CLOUD_POLICY = 'ftw-cloud-2026-10-v3'
/** The statistics policy those terms include. */
export const STATS_POLICY = 'ftw-project-stats-2026-10-v3'

/** Under the pair action, in the iPhone's words. A tap opens the terms. */
export const PAIRING_NOTE = 'By pairing you accept the FTW Cloud terms.'
/** The privacy page's section that names the terms, as the iPhone links it. */
export const TERMS_URL = 'https://ftw.energy/privacy#statistics'

/** The grant this phone owes a home's box, after pairing accepted the terms. */
const owedKey = (siteId: string) => `ftw.cloud.grant.${siteId}`

/** Local storage, or none: blocked storage costs the grant, never the app. */
function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** Pairing accepts the current terms for this home. */
export function acceptByPairing(siteId: string, store: Storage | null = storage()): void {
  try {
    store?.setItem(owedKey(siteId), CLOUD_POLICY)
  } catch {
    /* the box page still shows whether Cloud is on */
  }
}

/** Whether this phone still owes this home's box the grant. */
export function owesGrant(siteId: string, store: Storage | null = storage()): boolean {
  try {
    return store?.getItem(owedKey(siteId)) === CLOUD_POLICY
  } catch {
    return false
  }
}

function paid(siteId: string, store: Storage | null): void {
  try {
    store?.removeItem(owedKey(siteId))
  } catch {
    /* asked again next time, and the box's answer settles it */
  }
}

/**
 * Who this phone is to the box's FTW Cloud, as the iPhone's `audience`:
 * nothing is known before hello, a viewer grants nothing, and an owner on a
 * box without the uplink or its API waits for an update.
 */
export function audience(site: SiteStore): 'owner' | 'ownerLater' | 'viewer' | 'unknown' {
  if (!site.heardFromBox) return 'unknown'
  if (!site.canConfigure) return 'viewer'
  const caps = site.session.caps
  return caps.has(CAP_CLOUD_LINK) && caps.has(CAP_API_PASSTHROUGH) ? 'owner' : 'ownerLater'
}

interface BoxCloud {
  state?: unknown
  cloudPolicy?: unknown
  cloudTermsAccepted?: unknown
}

interface StatsPolicy {
  policy?: unknown
  cloud_policy?: unknown
  cloud_includes_statistics?: unknown
  cloud_scopes?: unknown
}

/** The box names the same Cloud scopes as this app, no more and no fewer. */
function sameScopes(listed: unknown): boolean {
  if (!Array.isArray(listed) || listed.length !== CLOUD_SCOPES.length) return false
  const box = new Set(listed)
  return box.size === CLOUD_SCOPES.length && CLOUD_SCOPES.every((scope) => box.has(scope))
}

/** One grant at a time per home, however often the stream nudges. */
const paying = new Set<string>()

/**
 * Give the box the grant this phone owes it, if the box can take it now.
 *
 * Resolves to what happened, for a test: `adopted` when the box already ran
 * FTW Cloud on these terms (its page accepted them first), `granted` after the
 * POST, `none` when nothing was owed or this phone is a viewer, and `later`
 * when the grant stays owed.
 */
export async function grantIfDue(
  site: SiteStore,
  id: string,
  store: Storage | null = storage()
): Promise<'none' | 'adopted' | 'granted' | 'later'> {
  if (!owesGrant(id, store) || paying.has(id)) return 'none'
  const who = audience(site)
  if (who === 'viewer') {
    paid(id, store)
    return 'none'
  }
  if (who !== 'owner') return 'later'

  paying.add(id)
  try {
    const { callBox } = await import('./box-api')
    // The owner accepted on the box's own page, and the box runs FTW Cloud
    // with them: that is this phone's answer too, and it never grants again.
    // A box that cannot say is asked for the grant, as on the iPhone.
    const box = await callBox<BoxCloud>(site, { method: 'GET', path: '/api/cloud' }).catch(() => null)
    if (box?.state === 'on' && box.cloudPolicy === CLOUD_POLICY && box.cloudTermsAccepted === true) {
      paid(id, store)
      return 'adopted'
    }
    // A box that knows other terms, or other Cloud scopes, gets no grant
    // under these: the grant names exactly what the terms say.
    const policy = await callBox<StatsPolicy>(site, { method: 'GET', path: '/api/cloud/stats-policy' })
    if (
      policy?.policy !== STATS_POLICY ||
      policy.cloud_policy !== CLOUD_POLICY ||
      policy.cloud_includes_statistics !== true ||
      !sameScopes(policy.cloud_scopes)
    ) {
      return 'later'
    }
    await callBox(site, {
      method: 'POST',
      path: '/api/cloud/grant',
      body: { scopes: [...CLOUD_SCOPES], policy: CLOUD_POLICY },
    })
    paid(id, store)
    return 'granted'
  } catch {
    // Not answered, refused or starting: owed until the next connection.
    return 'later'
  } finally {
    paying.delete(id)
  }
}

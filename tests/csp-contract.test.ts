/* The CSP against the code that has to live under it.
 *
 * connect-src is the app's whole list of who it may call, and it is the
 * exfiltration guard: a compromised build meets the browser's refusal.
 * But a list nothing checks rots the other way too — an origin added in code
 * works from every curl and dies in every browser if the policy predates it.
 * This test holds the list to the origins the code names, so the next origin
 * added in code fails here instead of in a hand.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { CLOUD_URL } from '../src/lib/protocol/cloud'

function connectSrc(): string {
  const headers = readFileSync('public/_headers', 'utf8')
  const csp = headers.match(/Content-Security-Policy: ([^\n]+)/)?.[1]
  expect(csp, 'no CSP in public/_headers at all').toBeDefined()
  const connect = csp!.match(/connect-src ([^;]+)/)?.[1]
  expect(connect, 'a CSP with no connect-src allows everything').toBeDefined()
  return connect!
}

describe('the connect-src list', () => {
  it('carries every origin the code calls', () => {
    const list = connectSrc()
    expect(list, 'FTW Cloud is unreachable from a browser').toContain(new URL(CLOUD_URL).origin)
  })

  it('names FTW Cloud and nothing else', () => {
    // The retired relay and the sealed-copy escrow are gone; a build that
    // still reached them would be calling hosts nobody runs.
    const origins = connectSrc().trim().split(/\s+/)
    expect(origins).toEqual(["'self'", new URL(CLOUD_URL).origin])
  })

  it('never grows a wildcard', () => {
    // The guard is the explicitness. A '*' here would pass every origin
    // test above while deleting the property they exist for.
    expect(connectSrc()).not.toContain('*')
  })
})

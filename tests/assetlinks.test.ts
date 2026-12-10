/* The file that ties the native Android app to app.ftw.energy.
 *
 * Without it Android's Credential Manager refuses to make a passkey for the
 * RP ID app.ftw.energy, and does not open /p or /a in the app. Android fetches
 * it without a browser, so a typo shows up only as a passkey that cannot be
 * made. These tests catch it here. Format: developer.android.com, "Credential
 * Manager prerequisites" and "Configure assetlinks.json".
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const PATH = '/.well-known/assetlinks.json'
const PACKAGE = 'energy.ftw.app'
const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/

type Statement = {
  relation: string[]
  target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] }
}

function statements(): Statement[] {
  return JSON.parse(readFileSync(`public${PATH}`, 'utf8')) as Statement[]
}

function app(): Statement {
  const [first] = statements()
  if (!first) throw new Error('assetlinks.json has no statement')
  return first
}

describe('the assetlinks.json file', () => {
  it('is one statement for the app, with both relations', () => {
    const list = statements()
    expect(list).toHaveLength(1)
    expect(app().relation.slice().sort()).toEqual([
      'delegate_permission/common.get_login_creds',
      'delegate_permission/common.handle_all_urls',
    ])
    expect(app().target.namespace).toBe('android_app')
    expect(app().target.package_name).toBe(PACKAGE)
  })

  it('lists signing certificates as 32 colon-separated uppercase hex pairs', () => {
    const prints = app().target.sha256_cert_fingerprints
    expect(prints.length).toBeGreaterThan(0)
    for (const p of prints) expect(p).toMatch(FINGERPRINT)
    expect(new Set(prints).size).toBe(prints.length)
    expect(prints).toContain(
      '20:C2:02:88:7B:C2:83:5E:CB:CB:DD:13:C8:93:96:64:73:EF:03:10:E8:51:0A:ED:DD:9F:66:70:CB:AF:2B:00',
    )
    // Google Play's app signing key: a build installed from Play carries
    // this certificate, not the test key above.
    expect(prints).toContain(
      '0F:26:5D:B9:C5:7C:CB:4F:86:2C:9B:11:F6:68:9D:42:0A:F2:36:2C:76:94:5C:65:2A:44:EF:19:05:E5:9F:73',
    )
  })

  it('is served as JSON', () => {
    const headers = readFileSync('public/_headers', 'utf8')
    const block = headers.split(/\n(?=\S)/).find(b => b.startsWith(`${PATH}\n`))
    expect(block, `no _headers rule for ${PATH}`).toBeDefined()
    expect(block).toMatch(/^\s+Content-Type: application\/json$/m)
  })

  it('is never redirected or rewritten', () => {
    // Android refuses a 301, a 302 and a rewrite to HTML. Only /p and /a are
    // routed, and no catch-all exists to swallow /.well-known/.
    const rules = readFileSync('public/_redirects', 'utf8')
      .split('\n')
      .filter(l => l.trim() && !l.trim().startsWith('#'))
    for (const rule of rules) {
      const from = rule.trim().split(/\s+/)[0]
      expect(from, rule).not.toMatch(/^\/(\*|\.well-known)/)
    }
    expect(rules.map(r => r.trim().split(/\s+/)[0])).toEqual(['/p', '/a'])
    // not_found_handling stays "none", so there is no SPA fallback either.
    expect(readFileSync('wrangler.jsonc', 'utf8')).toMatch(/"not_found_handling":\s*"none"/)
  })
})

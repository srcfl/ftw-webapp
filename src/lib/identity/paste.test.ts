import { describe, it, expect } from 'vitest'
import { readPastedLink } from './paste'
import { buildEnrollmentUrl, EnrollmentError, type Enrollment } from './enrollment'

/* The pairing link, pasted where a camera would have read it.
 *
 * The box's Settings → FTW app copies exactly what its QR holds. A browser
 * with no camera has that and nothing else, so every refusal here has to say
 * what to copy instead — never "scan again" to someone with nothing to scan.
 */

const ENROLLMENT: Enrollment = {
  boxStaticPublic: new Uint8Array(32).fill(7),
  pairingCode: new Uint8Array(16).fill(1),
  rendezvousSecret: new Uint8Array(32).fill(2),
  lanHint: '',
  home: 'fjzyr67buzpyncqmjliwgezvde',
}

const LINK = buildEnrollmentUrl(ENROLLMENT)

function refusal(pasted: string): EnrollmentError {
  try {
    readPastedLink(pasted)
  } catch (err) {
    if (err instanceof EnrollmentError) return err
    throw err
  }
  throw new Error(`${JSON.stringify(pasted)} was taken as a pairing link`)
}

describe('a pasted pairing link', () => {
  it('reads the link Copy pairing link puts on the clipboard', () => {
    const read = readPastedLink(LINK)
    expect(read.fragment).toBe('#' + LINK.split('#')[1])
    expect(read.enrollment.boxStaticPublic).toEqual(ENROLLMENT.boxStaticPublic)
    expect(read.enrollment.home).toBe(ENROLLMENT.home)
  })

  it('takes the link with the spaces and line break a paste brings along', () => {
    expect(readPastedLink(`  ${LINK}\n`).fragment).toBe('#' + LINK.split('#')[1])
  })

  it('takes the fragment alone, the form a link that opened the app hands over', () => {
    const fragment = '#' + LINK.split('#')[1]
    expect(readPastedLink(fragment).fragment).toBe(fragment)
  })

  it('gives the same fragment the camera path pairs with', async () => {
    // One path after the paste: the fragment goes to the offer and from there
    // to pairWithBox, which parses it exactly as it parses a scanned link.
    const { parseEnrollmentFragment } = await import('./enrollment')
    const { fragment } = readPastedLink(LINK)
    expect(parseEnrollmentFragment(fragment)).toEqual(readPastedLink(LINK).enrollment)
  })

  it('refuses a link to anywhere else and says what to copy', () => {
    const elsewhere = LINK.replace('app.ftw.energy', 'app.ftw.energy.example.com')
    const err = refusal(elsewhere)
    expect(err.code).toBe('E_QR_NOT_FTW')
    expect(err.help).toMatch(/Copy pairing link/)
    expect(err.help).not.toMatch(/scan/i)
  })

  it('refuses words that are not a link, with the same sentence', () => {
    for (const pasted of ['', '   ', 'hello there', 'not a link', '#not-a-pairing-code']) {
      const err = refusal(pasted)
      expect(err.help, JSON.stringify(pasted)).toMatch(/not an FTW pairing link/)
    }
  })

  it('says a link was cut short rather than asking for a steadier hand', () => {
    const cut = LINK.slice(0, LINK.lastIndexOf('.'))
    const err = refusal(cut)
    expect(err.help).toMatch(/Copy the whole pairing link again/)
    expect(err.help).not.toMatch(/scan|steady/i)
  })

  it('keeps the sentence that names what to update', () => {
    const fromTheFuture = LINK.replace('#v3.', '#v9.')
    const err = refusal(fromTheFuture)
    expect(err.code).toBe('E_QR_VERSION')
    expect(err.help).toMatch(/newer version of the app/)
  })

  it('names the short code for what it is, and spends none of its tries', () => {
    // Copy pairing code and address puts `http://<box>#CODE` on the clipboard.
    // The phone apps trade it at that address; this https page may not call
    // it. Nothing here touches the network, so no try at the box is spent.
    for (const pasted of ['04HM-ASW9', '04hm asw9', 'http://ftw.local:8080#04HM-ASW9']) {
      const err = refusal(pasted)
      expect(err.help, pasted).toMatch(/short pairing code/)
      expect(err.help, pasted).toMatch(/Copy pairing link/)
    }
  })
})

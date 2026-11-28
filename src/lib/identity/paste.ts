/* A pairing link pasted rather than scanned.
 *
 * Beside the QR, the box's Settings → FTW app offers Copy pairing link: the
 * same https://app.ftw.energy/p#v3.… the QR holds. A browser with no camera,
 * or a computer, has no other way in. What is pasted then goes the way of a
 * link that opened the app: parsed here, shown with its box's fingerprint,
 * and paired only once someone agrees. A pasted link can come from anyone,
 * the same as one tapped in a message, so it is an offer and not a scan.
 *
 * The box also offers a short code with its address. The phone apps trade
 * that code with the box over the home network. This page lives at an https
 * origin and may not call a plain http address in the house, so it names the
 * link instead of spending one of the code's five tries.
 */

import { decodeBoxCode } from './boxcode'
import {
  EnrollmentError,
  parseEnrollmentFragment,
  parseEnrollmentUrl,
  type Enrollment,
} from './enrollment'

const NOT_A_LINK =
  "That is not an FTW pairing link. In your box's local dashboard, open Settings → FTW app, choose Show pairing code, then Copy pairing link."
const SHORT_CODE =
  'That is a short pairing code, which works only in the phone apps. Here, use the pairing link: in Settings → FTW app, choose Show pairing code, then Copy pairing link.'
const CUT_SHORT = 'Part of that link is missing. Copy the whole pairing link again.'

export interface PastedLink {
  /** `#v3.…`, the form a link that opened the app hands to the pairing screen. */
  fragment: string
  enrollment: Enrollment
}

/** Read a pasted link, or throw an EnrollmentError whose help says what to copy. */
export function readPastedLink(pasted: string): PastedLink {
  const text = pasted.trim()
  if (isShortCode(text)) throw new EnrollmentError('short code', 'E_QR_NOT_FTW', SHORT_CODE)

  try {
    if (text.startsWith('#')) return { fragment: text, enrollment: parseEnrollmentFragment(text) }
    const enrollment = parseEnrollmentUrl(text)
    return { fragment: new URL(text).hash, enrollment }
  } catch (err) {
    if (!(err instanceof EnrollmentError)) throw err
    // A version error already names what to update. Every other refusal was
    // worded for a camera, and nobody here is holding one up to the box.
    if (err.code === 'E_QR_VERSION') throw err
    throw new EnrollmentError(err.message, err.code, err.code === 'E_QR_NOT_FTW' ? NOT_A_LINK : CUT_SHORT)
  }
}

/** The box's eight characters, alone or after its address as `http://…#CODE`. */
function isShortCode(text: string): boolean {
  const hash = text.indexOf('#')
  const code = hash >= 0 && /^https?:\/\//i.test(text) ? text.slice(hash + 1) : text
  // Two groups of four, as the box shows it, so a few short words are not one.
  if (!/^[0-9a-z]{4}[ -]?[0-9a-z]{4}$/i.test(code)) return false
  try {
    decodeBoxCode(code)
    return true
  } catch {
    return false
  }
}

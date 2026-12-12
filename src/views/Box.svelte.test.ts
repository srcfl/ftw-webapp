import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import 'fake-indexeddb/auto'
import { render, screen } from '@testing-library/svelte'
import Box from './Box.svelte'
import { SiteStore } from '$lib/state/site.svelte'
import { db, type StoredSite } from '$lib/store/db'
import { deviceKey, localWrappingKey, openVaultStore } from '$lib/identity/vault'
import { leaveHome } from '$lib/state/leave'
import { CAP_ACCESS_AGENTS } from '$lib/protocol/contract'
import { ROLE_VIEWER } from '$lib/protocol/messages'
import { ASSISTANT_URL } from './HelpGroup.svelte'

/* Removing this phone is destructive on this device and needs the physical
 * QR code to undo. So it asks first — and asking is not decoration: a single
 * stray tap that cleared the vault would cost a trip to wherever the box is
 * mounted.
 *
 * What Settings owns is the question and the two answers to it. The order
 * behind the door — stop what is writing, then clear — belongs to the shell,
 * and is tested where it lives, in App.svelte.test.ts.
 */

const SITE_ID = 'sim-0001'
const BOX_KEY = new Uint8Array(32).fill(7)

function stubStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

async function pairedRow(): Promise<StoredSite> {
  const row: StoredSite = {
    siteId: SITE_ID,
    label: 'Home',
    boxStaticKey: BOX_KEY,
    addedAtMs: Date.UTC(2026, 7, 5),
    lastSeenAtMs: Date.now(),
  }
  const database = await db()
  await database.put('sites', row)
  return row
}

function said(): string {
  return (document.body.textContent ?? '').replace(/\s+/g, ' ')
}

/** Open a page of Settings, the way a tap on its row does. */
async function openPage(name: RegExp) {
  const row = await screen.findByRole('link', { name })
  location.hash = row.getAttribute('href') ?? ''
  await new Promise((r) => setTimeout(r, 20))
}

/** Remove this phone, and answer the question it asks. */
async function askToRemove() {
  await openPage(/remove this phone/i)
  ;(await screen.findByRole('button', { name: /^remove from this phone$/i })).click()
  await screen.findByText(/Remove this phone\?/)
}

function confirmRemove() {
  screen.getByRole('button', { name: /^remove$/i }).click()
}

function mounted() {
  // The tab's own address, as the shell sets it.
  history.replaceState(null, '', '/#/settings')
  const site = new SiteStore('test')
  void site.start(SITE_ID)
  // The shell's leave, as the shell supplies it: real, so "it cleared the
  // home" is a fact about the disk and not about a spy being called.
  const left = vi.fn(() => leaveHome({ home: site }))
  render(Box, { props: { site, leave: left } })
  return { site, left }
}

describe('leaving, from the phone', () => {
  beforeEach(async () => {
    vi.stubGlobal('localStorage', stubStorage())
    const database = await db()
    for (const store of ['sites', 'snapshot', 'tiles', 'meta', 'keys'] as const) {
      await database.clear(store)
    }
    await pairedRow()
    // A paired phone always has one, and it is what the box lists it by.
    const vault = openVaultStore()
    await deviceKey(vault, await localWrappingKey(vault))
  })

  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
  })

  it('lists the iPhone’s settings in its order', async () => {
    mounted()
    // The home's name, off this phone's own disk, heads the first group.
    await screen.findByRole('heading', { name: 'Home' })
    const rows = [...document.querySelectorAll('.ftw-row')].map((r) => (r.textContent ?? '').replace(/\s+/g, ' ').trim())
    const order = ['FTW on your box', 'Ask your AI assistant', 'Ask the community on Discord', 'Phones', 'Notifications', 'Remove this phone', 'With grid fee and tax', 'With VAT', 'Appearance', 'About FTW', 'Privacy']
    const found = order.map((label) => rows.findIndex((r) => r.startsWith(label)))
    expect(found.every((i) => i >= 0), rows.join(' | ')).toBe(true)
    expect([...found].sort((a, b) => a - b)).toEqual(found)
  })

  it('links to Access only when the box confirms that this owner can manage assistants', async () => {
    const { site } = mounted()
    const help = () => screen.getByTestId('help-assistant').getAttribute('href')
    expect(help()).toBe(ASSISTANT_URL)
    site.session = { ...site.session, heardFromBox: true, caps: new Set([CAP_ACCESS_AGENTS]) }
    await vi.waitFor(() => expect(help()).toBe('#/settings/access'))
    expect(screen.getByRole('link', { name: 'Assistants and phones' })).toBeTruthy()
    await openPage(/about ftw/i)
    expect(help()).toBe('#/settings/access')
    await openPage(/ask your ai assistant/i)
    const connect = await screen.findByRole('link', { name: 'Connect your assistant' })
    expect(connect.getAttribute('href')).toBe(ASSISTANT_URL)
    expect(said()).toContain('In Home Assistant, open FTW from the sidebar first.')
    site.session = { ...site.session, role: ROLE_VIEWER }
    await vi.waitFor(() => expect(said()).toContain('You have view-only access.'))
    expect(screen.queryByRole('link', { name: 'Connect your assistant' })).toBeNull()
  })

  /* Settings › Price shown: two switches for every price on this device,
   * the footer naming what is shown. */
  it('chooses the price shown, and names it', async () => {
    mounted()
    await screen.findByRole('heading', { name: 'Price shown' })
    const footer = () => screen.getByRole('heading', { name: 'Price shown' }).closest('.group')!.querySelector('.footer')!.textContent
    expect(footer()).toContain('TOTAL INCL. VAT')
    const fees = screen.getByRole('switch', { name: 'With grid fee and tax' })
    fees.click()
    await vi.waitFor(() => expect(footer()).toContain('SPOT INCL. VAT'))
    expect(localStorage.getItem('ftw.price.fees')).toBe('false')
    screen.getByRole('switch', { name: 'With grid fee and tax' }).click()
    await vi.waitFor(() => expect(footer()).toContain('TOTAL INCL. VAT'))
  })

  it('says what this web app is, on About', async () => {
    mounted()
    await openPage(/about ftw/i)

    // The box software and the web app are two releases. The readable version
    // and date say when this one shipped; the commit proves its exact bytes.
    expect(screen.getByText('Version').closest('.ftw-row')?.textContent).toContain(__APP_VERSION__)
    expect(screen.getByText('Build date')).toBeTruthy()
    expect(document.querySelector(`time[datetime="${__APP_BUILT_AT__}"]`)).toBeTruthy()
    expect(screen.getByText('Commit').closest('.ftw-row')?.textContent).toContain(__APP_BUILD__)
    expect(screen.getByRole('link', { name: /privacy policy/i }).getAttribute('href')).toMatch(/privacy$/)
    expect(screen.getByRole('heading', { name: 'Licenses' })).toBeTruthy()
  })

  it('names the box it is paired to, without needing to reach it', async () => {
    mounted()
    await openPage(/ftw on your box/i)

    // Nothing here connects. The box has to be nameable precisely when it is
    // out of reach, because that is one of the reasons someone opens this.
    const fingerprint = await screen.findByText(/^[0-9A-F]{6}$/)
    expect(fingerprint).toBeTruthy()
  })

  it('names this phone as the box lists it, so the other half of leaving can be done', async () => {
    mounted()
    await openPage(/remove this phone/i)
    // base64url, so the id can carry '-' and '_' as well as \w.
    await vi.waitFor(() => expect(said()).toMatch(/Your box calls this phone ?Phone [\w-]{8}/))
    expect(said()).toMatch(/Go to Settings → FTW app\./)
    expect(said()).toMatch(/Choose Remove next to Phone [\w-]{8}\./)
    expect(said()).toMatch(/Paired/)
  })

  it('spells out the browser time zone when the box only says local', async () => {
    const { site } = mounted()
    site.session = {
      ...site.session,
      box: { id: SITE_ID, build: 'test', tz: 'Local' },
    }
    await openPage(/ftw on your box/i)

    const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(await screen.findByText(browserTimeZone)).toBeTruthy()
    expect(screen.queryByText(/^local$/i)).toBeNull()
  })

  it('names no box at all rather than the wrong one', async () => {
    // The rows on this phone do not include the one it is pointed at: a row
    // cleared by an interrupted sign-out, or an id that moved on. Falling back
    // to whichever row comes first put another box's name on the screen, with
    // another box's pairing date under it — on the one screen whose whole job
    // is saying which box this is.
    const database = await db()
    await database.clear('sites')
    await database.put('sites', {
      siteId: 'someone-elses-box',
      label: 'Other',
      boxStaticKey: new Uint8Array(32).fill(3),
      addedAtMs: Date.UTC(2024, 0, 9),
      lastSeenAtMs: Date.now(),
    })

    mounted()
    await openPage(/ftw on your box/i)
    // Long enough for the reads behind the name to finish and paint.
    await new Promise((r) => setTimeout(r, 50))
    expect(
      screen.queryByText(/^[0-9A-F]{6}$/),
      'named a box this phone is not paired to'
    ).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Other' }), 'named another home').toBeNull()

    screen.getByRole('button', { name: /^back$/i }).click()
    await new Promise((r) => setTimeout(r, 50))
    await openPage(/remove this phone/i)
    await vi.waitFor(() => expect(said()).toMatch(/Your box calls this phone/))
    expect(said(), 'dated this pairing from another one').not.toMatch(/Paired/)
  })

  it('asks before it clears anything', async () => {
    const { left } = mounted()

    await openPage(/remove this phone/i)
    ;(await screen.findByRole('button', { name: /^remove from this phone$/i })).click()
    await new Promise((r) => setTimeout(r, 20))

    expect(left, 'one tap removed the phone').not.toHaveBeenCalled()
    const database = await db()
    expect(await database.get('sites', SITE_ID), 'one tap cleared the home').toBeTruthy()

    // And it says which half it is doing: this phone, not the box's list.
    expect(said()).toMatch(/Remove this phone\?/)
    expect(said()).toMatch(/Your box and everything on it stay as they are/i)
    expect(said()).toMatch(/scan a new pairing QR from your box/i)
    // No promise that the box lists this phone: a key that never finished
    // pairing was never recorded, and one removed on the box already is gone.
    expect(said(), 'promised a list this app cannot see').not.toMatch(/will still list/i)
  })

  it('clears the home once it is confirmed, and says the app can go back', async () => {
    const { left } = mounted()

    await askToRemove()
    confirmRemove()
    await vi.waitFor(() => expect(left).toHaveBeenCalled())

    const database = await db()
    await vi.waitFor(async () => expect(await database.get('sites', SITE_ID)).toBeUndefined())
  })

  it('says the home is still here when clearing it did not finish', async () => {
    const database = await db()
    vi.spyOn(database, 'clear').mockRejectedValue(new Error('quota exceeded'))
    const { left } = mounted()

    await askToRemove()
    confirmRemove()

    // Never the pairing screen for a home that is still on the disk.
    await vi.waitFor(() =>
      expect((document.body.textContent ?? '').replace(/\s+/g, ' ')).toMatch(
        /still on this phone and still works/i
      )
    )
    expect(left).toHaveBeenCalled()
    const stillThere = await database.get('sites', SITE_ID)
    expect(stillThere, 'the home this screen says is still here').toBeTruthy()
  })

  it('opens on the unfinished removal when the shell says so', async () => {
    // A failed leave tears this screen down with every other view when the
    // shell puts the home back, so the instance that met the failure — and
    // held it in local state — is gone. The shell's word is what keeps the
    // sentence on screen instead of a button pretending nothing happened.
    const site = new SiteStore('test')
    void site.start(SITE_ID)
    render(Box, { props: { site, leave: vi.fn(async () => {}), stuck: true } })

    const said = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')
    await vi.waitFor(() => expect(said()).toMatch(/That didn.t finish/i))
    expect(said()).toMatch(/still on this phone and still works/i)
  })
})

/* A home paired while the relay and the sealed copy still ran.
 *
 * Its row keeps the fields they wrote; nothing reads them. Settings has no
 * copy to keep or remove, as on the iPhone, and leaving reaches for nothing.
 */
describe('a home paired before the sealed copy went', () => {
  let calls: string[]

  beforeEach(async () => {
    vi.stubGlobal('localStorage', stubStorage())
    const database = await db()
    for (const store of ['sites', 'snapshot', 'tiles', 'meta', 'keys'] as const) {
      await database.clear(store)
    }
    const row = await pairedRow()
    await database.put('sites', {
      ...row,
      rendezvousSecret: new Uint8Array(32).fill(9),
      escrow: true,
    } as StoredSite)
    const vault = openVaultStore()
    await deviceKey(vault, await localWrappingKey(vault))
    calls = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls.push('fetch')
        throw new TypeError('offline')
      })
    )
  })

  afterEach(() => {
    document.body.replaceChildren()
    history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('names the home and offers no copy', async () => {
    mounted()
    await screen.findByRole('heading', { name: 'Home' })
    expect(said()).not.toMatch(/if you lose this phone|sealed copy/i)
  })

  it('leaves with the iPhone’s words and no request', async () => {
    const { left } = mounted()

    await askToRemove()
    expect(said()).toContain('FTW forgets your home on this phone. To come back, scan a new pairing QR from your box.')
    expect(said()).not.toMatch(/sealed copy|passkey brings/i)

    confirmRemove()
    await vi.waitFor(() => expect(left).toHaveBeenCalled())
    expect(calls, 'leaving reached for the network').toEqual([])
  })
})

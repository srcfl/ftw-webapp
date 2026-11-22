/* Settings' pages, as the iPhone pushes them: a list, and one page at a time
 * opened from a row.
 *
 * Each page has an address under #/settings, so the browser's back and a
 * link from a notification land where a person expects. The shell only reads
 * the first segment to pick the tab; this reads the rest.
 */

export const SETTINGS_PAGES = ['cars', 'version', 'notifications', 'access', 'recovery', 'remove', 'about'] as const

/** A page of Settings, or null for the list itself. */
export type SettingsPage = (typeof SETTINGS_PAGES)[number] | null

/**
 * Which page an address opens.
 *
 * The tab was #/home and #/box before it was #/settings, and a tap on "A
 * newer FTW is ready" used to land at #/home?version; all of them still
 * open where they meant to.
 */
export function settingsPage(hash: string): SettingsPage {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?')
  const [tab, page] = path.split('/')
  if (tab !== 'settings' && tab !== 'home' && tab !== 'box') return null
  const named = SETTINGS_PAGES.find((p) => p === page)
  if (named) return named
  return query.split('&').some((part) => part.split('=')[0] === 'version') ? 'version' : null
}

/** The address of a page. */
export function settingsHash(page: SettingsPage): string {
  return page === null ? '#/settings' : `#/settings/${page}`
}

/**
 * The page on screen, following the address.
 *
 * Back goes back in the browser's history when the list is what came before,
 * so the browser's own back and this one agree. Opened straight from a link,
 * there is nothing of this app's to go back to, so back replaces the address
 * with the list instead of leaving the app.
 */
export class SettingsNav {
  page = $state<SettingsPage>(null)
  #fromList = false

  constructor() {
    if (typeof location !== 'undefined') this.page = settingsPage(location.hash)
  }

  /** Returns a teardown, so a component can own the listener. */
  listen(): () => void {
    const onHashChange = () => {
      const next = settingsPage(location.hash)
      // Another tab's address is not a page of this one; what was open stays
      // open behind it, as on the iPhone. The tab itself, #/settings, is the
      // list.
      if (next === null && !/^#\/?(settings|home|box)(?:[/?]|$)/.test(location.hash)) return
      // Within a page (a car of Settings › Cars) the way back stays as it was.
      if (next !== this.page) this.#fromList = this.page === null && next !== null
      this.page = next
    }
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }

  back(): void {
    if (this.#fromList) {
      history.back()
      return
    }
    history.replaceState(null, '', location.pathname + location.search + settingsHash(null))
    this.page = null
  }
}

/* Navigation, in full.
 *
 * Four screens. A router library would bring a matcher, a history stack and
 * a lifecycle to choose between them, none of which this app has a use for.
 * The hash is enough, and it comes with the back button already working —
 * which is what a phone user reaches for first.
 *
 * Reading location.hash costs nothing at startup, so this stays off the path
 * to the first frame. The History view itself is loaded on demand.
 */

export type Route = 'now' | 'plan' | 'history' | 'home'

/** A page pushed over a tab, as the iPhone pushes one onto a tab's stack:
 *  the electricity price, opened from Now, Plan or History; the car, opened
 *  from Now; or a node's own page, opened from Now's ring or a History row. */
export type Page = 'price' | 'car' | `node/${'solar' | 'home' | 'battery' | 'grid'}`

const PAGES: Page[] = ['price', 'car']

/** The tab a page belongs to, or null for one that stays over whichever
 *  tab opened it. The car is Now's, as on the iPhone. */
function homeTab(page: Page): Route | null {
  return page === 'car' ? 'now' : null
}

const ROUTES: Route[] = ['now', 'plan', 'history', 'home']

/** Position of a route in the tab bar. The shell reads slide direction from
 * it: a tap further down the bar arrives from the right, back up it from
 * the left. */
export function routeIndex(route: Route): number {
  return ROUTES.indexOf(route)
}

/** The address of the fourth tab. Its route keeps the iPhone's own name for
 * it, `home`; what it shows and says is Settings. */
const SETTINGS = 'settings'

function fromHash(hash: string): Route {
  // The first segment names the tab: #/settings/notifications is Settings.
  const name = hash.replace(/^#\/?/, '').split(/[?/]/)[0]
  // The fourth tab was Box, then Home; a link or bookmark to either still
  // lands there.
  if (name === SETTINGS || name === 'box') return 'home'
  return ROUTES.find((r) => r === name) ?? 'now'
}

/** The page an address opens over its tab, or null. */
export function pageOf(hash: string): Page | null {
  const node = /^#\/node\/(solar|home|battery|grid)(?:[?/]|$)/.exec(hash)?.[1]
  if (node) return `node/${node}` as Page
  const name = hash.replace(/^#\/?/, '').split(/[?/]/)[0]
  return PAGES.find((p) => p === name) ?? null
}

/** The tab's address: Now is the bare app. */
function tabHash(route: Route): string {
  return route === 'now' ? '' : `#/${route === 'home' ? SETTINGS : route}`
}

/** This document with another hash. */
function address(hash: string): string {
  return location.pathname + location.search + hash
}

export class Router {
  current = $state<Route>('now')
  /** The page over the tab. The tab underneath stays the one it came from,
   *  and a link straight to a page opens it over Now. */
  page = $state<Page | null>(null)
  /** The page was opened from inside the app, so back is the browser's. */
  #pushed = false

  constructor() {
    if (typeof location === 'undefined') return
    this.page = pageOf(location.hash)
    if (!this.page) this.current = fromHash(location.hash)
    else this.current = homeTab(this.page) ?? this.current
  }

  /** Returns a teardown, so a component can own the listener. */
  listen(): () => void {
    const onHashChange = () => {
      const page = pageOf(location.hash)
      if (page) {
        // A second event for the page already open changes nothing.
        if (page !== this.page) this.#pushed = this.page === null
        this.page = page
        this.current = homeTab(page) ?? this.current
        return
      }
      this.page = null
      this.current = fromHash(location.hash)
    }
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }

  /**
   * Back from a page to its tab. Through the browser's history when the app
   * pushed the page, so the browser's back and this one agree; opened from a
   * link, back replaces the address with the tab's instead of leaving.
   */
  back(): void {
    if (this.#pushed) {
      this.#pushed = false
      history.back()
      return
    }
    history.replaceState(null, '', address(tabHash(this.current)))
    this.page = null
  }

  /**
   * A tab tap. It closes a page over the tab, and the page leaves the
   * browser's history with it, so back from the new tab goes to the tab the
   * page was opened over and never finds the page under the new one. A tap
   * on the tab under the page is back.
   */
  go(route: Route): void {
    if (this.page && route === this.current) {
      this.back()
      return
    }
    // Through the hash rather than straight to the field, so the back button
    // and a shared link both land where the user expects.
    if (this.page && this.#pushed) location.replace(address(tabHash(route) || '#'))
    else {
      if (this.page) history.replaceState(null, '', address(tabHash(this.current)))
      location.hash = tabHash(route)
    }
    this.current = route
    this.page = null
    this.#pushed = false
  }
}

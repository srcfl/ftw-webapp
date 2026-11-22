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

export type Route = 'now' | 'car' | 'plan' | 'history' | 'home'

const ROUTES: Route[] = ['now', 'plan', 'history', 'home']

/** Position of a route in the tab bar. The shell reads slide direction from
 * it: a tap further down the bar arrives from the right, back up it from
 * the left. The car page is opened from Now and sits just after it. */
export function routeIndex(route: Route): number {
  return route === 'car' ? 0.5 : ROUTES.indexOf(route)
}

/** The tab a route belongs to: the car page is Now's, as on the iPhone. */
export function tabOf(route: Route): Route {
  return route === 'car' ? 'now' : route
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
  if (name === 'car') return 'car'
  return ROUTES.find((r) => r === name) ?? 'now'
}

export class Router {
  current = $state<Route>('now')
  /** The route before this one in this run, so a page's back can go back. */
  previous: Route | null = null

  constructor() {
    if (typeof location !== 'undefined') this.current = fromHash(location.hash)
  }

  /** Returns a teardown, so a component can own the listener. */
  listen(): () => void {
    const onHashChange = () => {
      const next = fromHash(location.hash)
      if (next !== this.current) this.previous = this.current
      this.current = next
    }
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }

  go(route: Route): void {
    // Through the hash rather than straight to the field, so the back button
    // and a shared link both land where the user expects.
    location.hash = route === 'now' ? '' : `#/${route === 'home' ? SETTINGS : route}`
    if (route !== this.current) this.previous = this.current
    this.current = route
  }
}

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

/** A node's own page: its figure and its one timeline. The car has a page
 *  of its own. */
export type NodePage = 'solar' | 'home' | 'battery' | 'grid'

const NODE_PAGES: readonly NodePage[] = ['solar', 'home', 'battery', 'grid']

/** The node a `#/node/<name>` address opens, or null. */
export function nodeFromHash(hash: string): NodePage | null {
  const name = /^#\/node\/([a-z]+)/.exec(hash)?.[1]
  return NODE_PAGES.find((n) => n === name) ?? null
}

/** Open a node's page over the tab on screen, as a step the back button
 *  undoes. */
export function openNode(node: NodePage): void {
  location.hash = `#/node/${node}`
}

export class Router {
  current = $state<Route>('now')
  /** A node's page over the current tab, or null. The tab stays the one it
   *  was opened from. */
  node = $state<NodePage | null>(null)
  /** The page was opened from inside the app, so going back is a step back;
   *  a link straight to it goes back to its tab instead. */
  #nodeOpened = false

  constructor() {
    if (typeof location === 'undefined') return
    this.node = nodeFromHash(location.hash)
    this.current = this.node ? 'now' : fromHash(location.hash)
  }

  /** Returns a teardown, so a component can own the listener. */
  listen(): () => void {
    const onHashChange = () => {
      const node = nodeFromHash(location.hash)
      if (node && !this.node) this.#nodeOpened = true
      this.node = node
      if (!node) {
        this.#nodeOpened = false
        this.current = fromHash(location.hash)
      }
    }
    addEventListener('hashchange', onHashChange)
    return () => removeEventListener('hashchange', onHashChange)
  }

  /** Back from a node's page to where it was opened. */
  leaveNode(): void {
    if (this.#nodeOpened) history.back()
    else location.replace(this.current === 'now' ? '#/' : `#/${this.current === 'home' ? SETTINGS : this.current}`)
  }

  go(route: Route): void {
    // Through the hash rather than straight to the field, so the back button
    // and a shared link both land where the user expects.
    location.hash = route === 'now' ? '' : `#/${route === 'home' ? SETTINGS : route}`
    this.current = route
    // A tab tap leaves a node's page for that tab's top.
    this.node = null
  }
}

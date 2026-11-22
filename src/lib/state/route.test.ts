import { describe, it, expect, afterEach } from 'vitest'
import { nodeFromHash, openNode, routeIndex, Router } from './route.svelte'

/* The shell reads slide direction from this ordering, so the numbers have to
 * match the order the tab bar draws them in — now on the left, home on the
 * right. */
describe('routeIndex', () => {
  it('numbers the routes in tab bar order', () => {
    expect(routeIndex('now')).toBe(0)
    expect(routeIndex('plan')).toBe(1)
    expect(routeIndex('history')).toBe(2)
    expect(routeIndex('home')).toBe(3)
  })
})

describe('Router', () => {
  afterEach(() => {
    location.hash = ''
  })

  /* The fourth tab was Box, then Home; an old link or bookmark still lands
   * on it. */
  it('opens Settings from an old #/box or #/home link', () => {
    location.hash = '#/box'
    expect(new Router().current).toBe('home')
    location.hash = '#/home?version'
    expect(new Router().current).toBe('home')
  })

  it('opens Settings and its pages at #/settings', () => {
    location.hash = '#/settings'
    expect(new Router().current).toBe('home')
    location.hash = '#/settings/notifications'
    expect(new Router().current).toBe('home')
  })

  it('shows #/settings for the fourth tab', () => {
    location.hash = '#/settings/about'
    const router = new Router()
    router.go('home')
    expect(location.hash).toBe('#/settings')
  })
})

describe('a node’s page', () => {
  afterEach(() => {
    location.hash = ''
  })

  it('reads the four nodes from the address, and nothing else', () => {
    expect(nodeFromHash('#/node/battery')).toBe('battery')
    expect(nodeFromHash('#/node/home')).toBe('home')
    // The car keeps its own page.
    expect(nodeFromHash('#/node/car')).toBeNull()
    expect(nodeFromHash('#/history')).toBeNull()
  })

  it('opens over the tab it came from and leaves the tab as it was', async () => {
    location.hash = '#/history'
    const router = new Router()
    const stop = router.listen()
    try {
      expect(router.current).toBe('history')
      openNode('grid')
      await new Promise((r) => setTimeout(r, 0))
      expect(router.node).toBe('grid')
      expect(router.current).toBe('history')
      // A tab tap leaves the page for that tab's top.
      router.go('plan')
      expect(router.node).toBeNull()
      expect(router.current).toBe('plan')
    } finally {
      stop()
    }
  })

  it('goes back to its tab from a link straight to it', () => {
    location.hash = '#/node/solar'
    const router = new Router()
    expect(router.node).toBe('solar')
    expect(router.current).toBe('now')
    router.leaveNode()
    expect(location.hash === '' || location.hash === '#/').toBe(true)
  })
})

import { describe, it, expect, afterEach, vi } from 'vitest'
import { pageOf, routeIndex, Router } from './route.svelte'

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
  /* The price is pushed over the tab it was opened from, as on the iPhone:
   * the tab underneath stays lit, and back returns to it. */
  it('opens the price over the tab it came from, and back returns there', () => {
    location.hash = '#/history'
    const router = new Router()
    const stop = router.listen()
    try {
      location.hash = '#/price?today'
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBe('price')
      expect(router.current).toBe('history')
      location.hash = '#/history'
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBeNull()
      expect(router.current).toBe('history')
    } finally {
      stop()
    }
  })

  it('opens a link to the price over Now, and back stays in the app', () => {
    location.hash = '#/price'
    const router = new Router()
    expect(router.page).toBe('price')
    expect(router.current).toBe('now')
    router.back()
    expect(router.page).toBeNull()
    expect(location.hash).toBe('')
  })

  /* The car is Now's page: opened from Now's car row, its tab stays Now,
   * and back returns there. A link straight to it opens it over Now too. */
  it('opens the car over Now, and back returns there', () => {
    location.hash = ''
    const router = new Router()
    const stop = router.listen()
    try {
      location.hash = '#/car?charger=carport'
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBe('car')
      expect(router.current).toBe('now')
      location.hash = ''
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBeNull()
      expect(router.current).toBe('now')
    } finally {
      stop()
    }
    location.hash = '#/car'
    const linked = new Router()
    expect(linked.page).toBe('car')
    expect(linked.current).toBe('now')
    linked.back()
    expect(linked.page).toBeNull()
    expect(location.hash).toBe('')
  })

  it('closes the page when a tab is chosen', () => {
    location.hash = '#/price'
    const router = new Router()
    router.go('plan')
    expect(router.page).toBeNull()
    expect(router.current).toBe('plan')
  })

  /* History, a node's page, then Plan: back from Plan is History, as the
   * person left it, never the page over Plan. */
  it('leaves a page out of the way back when a tab is chosen', async () => {
    location.hash = '#/history'
    await settled()
    const router = new Router()
    const stop = router.listen()
    try {
      location.hash = '#/node/grid'
      await settled()
      expect(router.page).toBe('node/grid')
      const depth = history.length
      router.go('plan')
      await settled()
      expect(location.hash).toBe('#/plan')
      // The page's entry became Plan's.
      expect(history.length).toBe(depth)
      history.back()
      // jsdom delivers a traversal on its own task. A fixed 10 ms was enough
      // on a quiet machine and not on a busy runner (main, 26 Nov), so wait
      // for the address rather than for the clock.
      await vi.waitFor(() => expect(location.hash).toBe('#/history'), { timeout: 2_000 })
      expect(router.page).toBeNull()
      expect(router.current).toBe('history')
    } finally {
      stop()
    }
  })

  /* The tab under the page, tapped, is back to it. */
  it('goes back to the tab under the page when that tab is chosen', async () => {
    location.hash = '#/history'
    await settled()
    const router = new Router()
    const stop = router.listen()
    try {
      location.hash = '#/price?today'
      await settled()
      const depth = history.length
      router.go('history')
      await settled()
      expect(location.hash).toBe('#/history')
      expect(history.length).toBe(depth)
      expect(router.page).toBeNull()
      expect(router.current).toBe('history')
    } finally {
      stop()
    }
  })

  /* A link opened the price over Now. A tab tap puts Now where the page
   * was, so back from the tab is Now. */
  it('puts Now under the tab chosen from a linked page', async () => {
    location.hash = '#/price'
    await settled()
    const router = new Router()
    const stop = router.listen()
    try {
      router.go('plan')
      await settled()
      expect(location.hash).toBe('#/plan')
      history.back()
      await vi.waitFor(() => expect(location.hash).toBe(''), { timeout: 2_000 })
      expect(router.page).toBeNull()
      expect(router.current).toBe('now')
    } finally {
      stop()
    }
  })
})

/** The browser's hash changes and its back arrive as tasks. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10))
}

describe('pageOf', () => {
  it('reads the page from the address', () => {
    expect(pageOf('#/price')).toBe('price')
    expect(pageOf('#/price?today')).toBe('price')
    expect(pageOf('#/car')).toBe('car')
    expect(pageOf('#/car?charger=carport')).toBe('car')
    expect(pageOf('#/plan')).toBeNull()
    expect(pageOf('')).toBeNull()
  })

  it('reads a node’s page, the four nodes and nothing else', () => {
    expect(pageOf('#/node/battery')).toBe('node/battery')
    expect(pageOf('#/node/home')).toBe('node/home')
    // The car has a page of its own.
    expect(pageOf('#/node/car')).toBeNull()
    expect(pageOf('#/node/batteryx')).toBeNull()
  })
})

describe('a node’s page', () => {
  afterEach(() => {
    location.hash = ''
  })

  it('opens over the tab it came from, and back returns there', () => {
    location.hash = '#/history'
    const router = new Router()
    const stop = router.listen()
    try {
      location.hash = '#/node/grid'
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBe('node/grid')
      expect(router.current).toBe('history')
      location.hash = '#/history'
      dispatchEvent(new HashChangeEvent('hashchange'))
      expect(router.page).toBeNull()
      expect(router.current).toBe('history')
    } finally {
      stop()
    }
  })

  it('opens a link to a node over Now, and back stays in the app', () => {
    location.hash = '#/node/solar'
    const router = new Router()
    expect(router.page).toBe('node/solar')
    expect(router.current).toBe('now')
    router.back()
    expect(router.page).toBeNull()
    expect(location.hash).toBe('')
  })
})

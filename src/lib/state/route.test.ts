import { describe, it, expect, afterEach } from 'vitest'
import { routeIndex, Router, tabOf } from './route.svelte'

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

  it('puts the car page just after Now, whose tab it belongs to', () => {
    expect(routeIndex('car')).toBeGreaterThan(routeIndex('now'))
    expect(routeIndex('car')).toBeLessThan(routeIndex('plan'))
    expect(tabOf('car')).toBe('now')
    expect(tabOf('plan')).toBe('plan')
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

  it('opens the car page at #/car, with or without its charger', () => {
    location.hash = '#/car'
    expect(new Router().current).toBe('car')
    location.hash = '#/car?charger=carport'
    expect(new Router().current).toBe('car')
  })

  it('remembers where the car page was opened from', () => {
    location.hash = ''
    const router = new Router()
    const stop = router.listen()
    location.hash = '#/car'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(router.current).toBe('car')
    expect(router.previous).toBe('now')
    stop()
  })

  it('shows #/settings for the fourth tab', () => {
    location.hash = '#/settings/about'
    const router = new Router()
    router.go('home')
    expect(location.hash).toBe('#/settings')
  })
})

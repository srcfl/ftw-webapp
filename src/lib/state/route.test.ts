import { describe, it, expect, afterEach } from 'vitest'
import { routeIndex, Router } from './route.svelte'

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

import { describe, it, expect, afterEach } from 'vitest'
import { settingsHash, settingsPage, SettingsNav } from './settings-nav.svelte'

describe('settingsPage', () => {
  it('reads the page from the address', () => {
    expect(settingsPage('#/settings')).toBeNull()
    expect(settingsPage('#/settings/notifications')).toBe('notifications')
    expect(settingsPage('#/settings/remove')).toBe('remove')
    expect(settingsPage('#/settings/nothing-here')).toBeNull()
  })

  /* A tap on "A newer FTW is ready" landed at #/home?version before the tab
   * was Settings; an older notice still opens the version. */
  it('opens the version from the old addresses', () => {
    expect(settingsPage('#/home?version')).toBe('version')
    expect(settingsPage('#/home?a=1&version')).toBe('version')
    expect(settingsPage('#/box')).toBeNull()
    expect(settingsPage('#/home')).toBeNull()
  })

  it('is no page of Settings on another tab', () => {
    expect(settingsPage('')).toBeNull()
    expect(settingsPage('#/plan?version')).toBeNull()
    expect(settingsPage('#/now/version')).toBeNull()
  })

  it('writes the address it reads', () => {
    expect(settingsHash(null)).toBe('#/settings')
    for (const page of ['version', 'notifications', 'access', 'recovery', 'remove', 'about'] as const) {
      expect(settingsPage(settingsHash(page))).toBe(page)
    }
  })
})

describe('SettingsNav', () => {
  afterEach(() => {
    history.replaceState(null, '', '/')
  })

  it('goes back to the list without leaving the app when opened from a link', () => {
    history.replaceState(null, '', '/#/settings/about')
    const nav = new SettingsNav()
    expect(nav.page).toBe('about')
    nav.back()
    expect(nav.page).toBeNull()
    expect(location.hash).toBe('#/settings')
  })

  it('follows the address while it stays on Settings', () => {
    history.replaceState(null, '', '/#/settings')
    const nav = new SettingsNav()
    const stop = nav.listen()
    history.replaceState(null, '', '/#/settings/access')
    dispatchEvent(new HashChangeEvent('hashchange'))
    expect(nav.page).toBe('access')
    // Another tab leaves the page where it was.
    history.replaceState(null, '', '/#/plan')
    dispatchEvent(new HashChangeEvent('hashchange'))
    expect(nav.page).toBe('access')
    // The tab itself is the list.
    history.replaceState(null, '', '/#/settings')
    dispatchEvent(new HashChangeEvent('hashchange'))
    expect(nav.page).toBeNull()
    stop()
  })
})

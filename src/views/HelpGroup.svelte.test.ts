/* Help: the owner's own assistant first, then the community on Discord, as
 * the iPhone has it. Both go to ftw.energy, never to an invite: the site's
 * /discord redirects to the current one. */

import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/svelte'
import HelpGroup, { ASSISTANT_URL, DISCORD_URL } from './HelpGroup.svelte'
import About from './About.svelte'

describe('Help', () => {
  afterEach(() => document.body.replaceChildren())

  it('asks the assistant first, then the community, on ftw.energy', () => {
    render(HelpGroup)
    expect(screen.getByRole('heading', { name: 'Help' })).toBeTruthy()
    const links = [...document.querySelectorAll('a.ftw-row')] as HTMLAnchorElement[]
    expect(links.map((a) => (a.textContent ?? '').trim())).toEqual(['Ask your AI assistant', 'Ask the community on Discord'])
    expect(links.map((a) => a.getAttribute('href'))).toEqual([ASSISTANT_URL, DISCORD_URL])
    expect(ASSISTANT_URL).toBe('https://ftw.energy/start#assistant')
    expect(DISCORD_URL).toBe('https://ftw.energy/discord')
    expect(document.body.textContent).toContain('An assistant you let in can read your box.')
  })

  it('stands in About FTW too, before privacy', () => {
    render(About)
    const headings = screen.getAllByRole('heading').map((h) => h.textContent?.trim())
    expect(headings.indexOf('Help')).toBeGreaterThan(-1)
    expect(headings.indexOf('Help')).toBeLessThan(headings.indexOf('Privacy and support'))
  })
})

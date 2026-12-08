/* Help: the owner's own assistant first, then the community on Discord, as
 * the iPhone has it. The guide is the fallback to in-app Access; Discord uses ftw.energy: the site's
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
    expect(document.body.textContent).toContain('You choose what the assistant can see.')
  })

  it('leads an owner to Access and keeps community help separate', () => {
    render(HelpGroup, { props: { canManageAssistants: true } })
    expect(screen.getByTestId('help-assistant').getAttribute('href')).toBe('#/settings/access')
    expect(screen.getByTestId('help-discord').getAttribute('href')).toBe(DISCORD_URL)
  })

  it('stands in About FTW too, before privacy', () => {
    render(About)
    const headings = screen.getAllByRole('heading').map((h) => h.textContent?.trim())
    expect(headings.indexOf('Help')).toBeGreaterThan(-1)
    expect(headings.indexOf('Help')).toBeLessThan(headings.indexOf('Privacy and support'))
  })
})

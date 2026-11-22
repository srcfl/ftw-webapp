/* The app's one switch.
 *
 * Wave 1's Settings rows drew an ink switch and the mode sheet a green one
 * of its own. The iPhone has one, OnSwitch, green when on, since an ink
 * track under a light knob looked the same as off. jsdom computes no style,
 * so the look is held at its source: one switch, whose on reads the live
 * green, and no list of its own that draws another.
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { render, screen, cleanup } from '@testing-library/svelte'
import Row from './Row.svelte'

afterEach(() => cleanup())

/** A rule's body in a component's style block. */
function rule(file: string, selector: string): string {
  const source = readFileSync(file, 'utf8')
  const css = source.slice(source.lastIndexOf('<style>'))
  const at = css.indexOf(`\n  ${selector} {`)
  expect(at, `no ${selector} rule in ${file}`).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('\n  }', at))
}

describe('the switch', () => {
  it('is green when on, on a line when off', () => {
    expect(rule('src/lib/ui/Switch.svelte', 'input:checked')).toMatch(/background:\s*var\(--live\)/)
    expect(rule('src/lib/ui/Switch.svelte', 'input')).toMatch(/background:\s*var\(--line\)/)
  })

  it('is the one Settings and the mode sheet draw', () => {
    for (const file of ['src/lib/ui/Row.svelte', 'src/lib/ui/ModeSheet.svelte']) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} does not use the switch`).toMatch(/import Switch from '\.\/Switch\.svelte'/)
      expect(source, `${file} draws a switch of its own`).not.toMatch(/role=["']switch["']/)
    }
  })

  it('flips from anywhere on its row', () => {
    const onchange = vi.fn()
    render(Row, { props: { label: 'With VAT', toggle: { checked: true, onchange } } })
    const control = screen.getByRole('switch', { name: 'With VAT' }) as HTMLInputElement
    expect(control.checked).toBe(true)
    screen.getByText('With VAT').click()
    expect(onchange).toHaveBeenCalledTimes(1)
  })
})

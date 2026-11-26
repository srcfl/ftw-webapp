/* The base layer styles elements and three utilities, never a class a
 * component might pick for itself.
 *
 * A global .label and .card restyled any component that named something
 * label or card: mono capitals, a border, a padding it never asked for.
 * Three components met it in a week. Each word now lives with the
 * component that draws it.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'

/** Classes meant for the whole app: figures, copyable text, screen reader text. */
const UTILITIES = ['num', 'selectable', 'sr-only']

describe('the base layer', () => {
  it('styles no class but the utilities', () => {
    const css = readFileSync('src/styles/base.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const classes = [...css.matchAll(/\.([a-z][\w-]*)/gi)].map((m) => m[1])
    expect([...new Set(classes)].filter((c) => !UTILITIES.includes(c!))).toEqual([])
  })

  it('leaves each component that draws a label or a card to style its own', () => {
    const files = readdirSync('src', { recursive: true })
      .map(String)
      .filter((f) => f.endsWith('.svelte'))
    for (const file of files) {
      const source = readFileSync(`src/${file}`, 'utf8')
      const css = source.slice(source.lastIndexOf('<style>'))
      for (const name of ['label', 'card']) {
        if (!new RegExp(`class="(?:[^"]* )?${name}(?: [^"]*)?"`).test(source)) continue
        expect(css, `${file} draws a .${name} it does not style`).toMatch(new RegExp(`\\n  \\.${name} \\{`))
      }
    }
  })
})

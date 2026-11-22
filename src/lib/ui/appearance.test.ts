import { describe, it, expect, vi, afterEach } from 'vitest'
import { APPEARANCE_KEY, setAppearance, storedAppearance, themeFor } from './appearance'

function stubStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  }
}

describe('appearance', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    document.head.replaceChildren()
    delete document.documentElement.dataset.theme
  })

  /* The iPhone opens dark until the person picks (Fredrik, 26 Oct 2026). */
  it('is dark until someone picks', () => {
    vi.stubGlobal('localStorage', stubStorage())
    expect(storedAppearance()).toBe('dark')
    localStorage.setItem(APPEARANCE_KEY, 'something old')
    expect(storedAppearance()).toBe('dark')
  })

  it('is dark when storage is blocked', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new DOMException('blocked', 'SecurityError')
      },
      setItem: () => {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
    expect(storedAppearance()).toBe('dark')
    // And a pick still shows, for as long as the app is open.
    expect(() => setAppearance('light')).not.toThrow()
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('matches the device only when asked to', () => {
    expect(themeFor('system', true)).toBe('light')
    expect(themeFor('system', false)).toBe('dark')
    expect(themeFor('dark', true)).toBe('dark')
    expect(themeFor('light', false)).toBe('light')
  })

  it('keeps the pick and shows it at once, with the browser bar in step', () => {
    vi.stubGlobal('localStorage', stubStorage())
    for (const media of ['(prefers-color-scheme: dark)', '(prefers-color-scheme: light)']) {
      const meta = document.createElement('meta')
      meta.name = 'theme-color'
      meta.media = media
      meta.content = 'unset'
      document.head.append(meta)
    }
    document.documentElement.style.setProperty('--surface', '#f5f6f8')

    setAppearance('light')

    expect(localStorage.getItem(APPEARANCE_KEY)).toBe('light')
    expect(storedAppearance()).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    const colours = [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map((m) => m.content)
    expect(colours).toEqual(['#f5f6f8', '#f5f6f8'])
    document.documentElement.style.removeProperty('--surface')
  })
})

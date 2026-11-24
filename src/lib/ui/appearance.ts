/* How the app looks: dark unless the person picks light or the device's own
 * setting, as on the iPhone. Dark is the default because light means live:
 * the glow on a live reading only shows on the dark ground.
 *
 * The choice is this browser's, kept in localStorage under `ftw.theme`. The
 * boot script in index.html reads the same key before the first frame, with
 * the same default; keep the two in step.
 */

export type Appearance = 'dark' | 'light' | 'system'

export const APPEARANCE_KEY = 'ftw.theme'

/** The picker's choices, in the iPhone's order and words. */
export const APPEARANCES: readonly { value: Appearance; title: string }[] = [
  { value: 'dark', title: 'Dark' },
  { value: 'light', title: 'Light' },
  { value: 'system', title: 'Match device' },
]

/** The stored choice, or dark when there is none or storage is blocked. */
export function storedAppearance(): Appearance {
  try {
    const stored = localStorage.getItem(APPEARANCE_KEY)
    return stored === 'light' || stored === 'system' ? stored : 'dark'
  } catch {
    return 'dark'
  }
}

/** The theme a choice shows. */
export function themeFor(choice: Appearance, deviceIsLight: boolean): 'dark' | 'light' {
  if (choice === 'system') return deviceIsLight ? 'light' : 'dark'
  return choice
}

function deviceIsLight(): boolean {
  try {
    return matchMedia('(prefers-color-scheme: light)').matches
  } catch {
    return false
  }
}

/**
 * Show a choice at once, and keep the browser's bar the colour of the app's
 * ground. The two theme-color tags in index.html follow the device by media
 * query; a choice that is not the device's own sets both.
 */
export function applyAppearance(choice: Appearance): void {
  const root = document.documentElement
  root.dataset.theme = themeFor(choice, deviceIsLight())
  const ground = getComputedStyle(root).getPropertyValue('--surface').trim()
  if (!ground) return
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = ground
  }
}

/** Keep a choice and show it. */
export function setAppearance(choice: Appearance): void {
  try {
    localStorage.setItem(APPEARANCE_KEY, choice)
  } catch {
    /* Blocked storage: the choice holds until the app is closed. */
  }
  applyAppearance(choice)
}

/**
 * Bring the browser's bar in step with the choice the boot script showed,
 * then follow the device while the choice is to match it.
 */
export function followDevice(): void {
  applyAppearance(storedAppearance())
  try {
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (storedAppearance() === 'system') applyAppearance('system')
    })
  } catch {
    /* No live media queries here: the resolution at launch stands. */
  }
}

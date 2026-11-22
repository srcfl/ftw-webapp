/* The room a tab has: the window's shape and the scrolling pane between the
 * bar and the tab bar. Now and Plan lay out from the same pane, so the
 * plan's strip lands in the same place on both (`strip-place.ts`). */

import { sideBySide } from '$lib/format/strip-place'

/** Bumped on each resize, so what reads the window's shape reads it again. */
let resized = $state(0)
if (typeof window !== 'undefined') window.addEventListener('resize', () => resized++)

/**
 * A window wider than it is high by a fifth, as the iPhone app gets on an
 * iPad on its side: the shell widens, Now stands its flow and plan side by
 * side, and the car's buttons take one line each.
 */
export const wideWindow = {
  get current(): boolean {
    void resized
    return typeof window === 'undefined' ? false : sideBySide(window.innerWidth, window.innerHeight)
  },
}

/** The scrolling pane around a view, followed as it changes size. */
export class Pane {
  width = $state(0)
  height = $state(0)

  /** Follow the pane around `el`. Returns the stop, for an effect. */
  follow(el: HTMLElement | null): (() => void) | undefined {
    const pane = el?.closest('main')
    if (!pane) return
    const read = () => {
      this.width = pane.clientWidth
      this.height = pane.clientHeight
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(read)
    watch.observe(pane)
    return () => watch.disconnect()
  }
}

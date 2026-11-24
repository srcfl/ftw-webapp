import { mount } from 'svelte'
import './styles/tokens.css'
import './styles/base.css'
import App from './App.svelte'
import { registerServiceWorker } from '$lib/pwa/service-worker.svelte'
import { markLinkPhase } from '$lib/perf/link'
import { followDevice } from '$lib/ui/appearance'

const target = document.getElementById('app')
if (!target) throw new Error('missing #app')

markLinkPhase('app-open')

// After load, never before: installing a worker re-fetches the whole shell,
// and the first launch is already spending its bandwidth on the box.
addEventListener('load', () => void registerServiceWorker())

export default mount(App, { target })

// The boot script resolves the theme before the first frame. After it, this
// puts the browser's bar in step and follows the device for an install set to
// match it; Settings › Appearance switches it at once.
addEventListener('load', followDevice)

<!--
  The Cars row at the head of Settings, on a box that keeps cars: the cars'
  names on the right, into Settings › Cars. Nothing on a box without them.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import Row from '$lib/ui/Row.svelte'
  import { carName } from '$lib/format/car'
  import { readCars } from '$lib/state/cars-read'
  import { settingsHash } from '$lib/state/settings-nav.svelte'
  import { CAP_API_PASSTHROUGH, CAP_DER_CAR } from '$lib/protocol/contract'
  import type { SiteStore } from '$lib/state/site.svelte'

  let { site }: { site: SiteStore } = $props()

  const keepsCars = $derived(site.session.caps.has(CAP_DER_CAR))
  let names = $state<string | null>(null)
  // Read once each time the list is shown and the box is there to ask.
  const ready = $derived(keepsCars && site.session.phase === 'streaming' && site.session.caps.has(CAP_API_PASSTHROUGH))
  $effect(() => {
    if (!ready) return
    let cancelled = false
    void readCars(untrack(() => site)).then(
      (cars) => {
        if (!cancelled) names = cars.map(carName).join(', ')
      },
      () => {}
    )
    return () => {
      cancelled = true
    }
  })
</script>

{#if keepsCars}
  <Row icon="car" label="Cars" value={names} href={settingsHash('cars')} testid="settings-cars" />
{/if}

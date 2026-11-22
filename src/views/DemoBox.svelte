<!-- Settings for the public simulator: the iPhone's demo list, as far as a
     demo has it. The home's name over what the simulated box runs, the look,
     what FTW is, and the way out.

     This component does not import identity, push, access, update or
     removal code. A demo must never read or clear a real phone's saved home,
     and never asks for a passkey. -->
<script lang="ts">
  import { onMount } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import { SettingsNav, settingsHash } from '$lib/state/settings-nav.svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import PageBar from '$lib/ui/PageBar.svelte'
  import AppearanceRow from '$lib/ui/AppearanceRow.svelte'
  import PriceShownGroup from '$lib/ui/PriceShownGroup.svelte'
  import About, { PRIVACY_URL } from '$views/About.svelte'

  interface Props {
    site: SiteStore
    onExit: () => void
  }

  let { site, onExit }: Props = $props()

  const nav = new SettingsNav()
  onMount(() => nav.listen())

  const build = $derived(site.session.box?.build ?? null)
</script>

<section class="settings">
  {#if nav.page === 'about'}
    <PageBar title="About FTW" back={() => nav.back()} />
    <About />
  {:else}
    <Group title="Demo home">
      <Row icon="box" label="FTW on your box" value={build} />
    </Group>

    <PriceShownGroup />

    <Group>
      <AppearanceRow />
    </Group>

    <Group>
      <Row icon="info" label="About FTW" href={settingsHash('about')} />
      <Row icon="hand" label="Privacy" href={PRIVACY_URL} />
      <Row icon="xmark-circle" label="Exit demo" onclick={onExit} />
      {#snippet footer()}
        <p>FTW {__APP_VERSION__}</p>
      {/snippet}
    </Group>
  {/if}
</section>

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
    max-width: 40rem;
    margin: 0 auto;
    padding: var(--space-4) var(--space-4) var(--space-7);
  }
</style>

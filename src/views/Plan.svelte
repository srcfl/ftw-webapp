<!--
  Plan — loaded after the first frame, as Now's plan is. The dial, the
  strip, the mode sheet and their rules are the rest of a glance, not the
  path to a reading, so a cold start never downloads them.
-->
<script lang="ts">
  import type { Component } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  let Page = $state<Component<{ site: SiteStore }> | null>(null)
  let failed = $state(false)
  $effect(() => {
    void import('./PlanPage.svelte').then(
      (m) => (Page = m.default),
      () => (failed = true),
    )
  })
</script>

{#if Page}
  <Page {site} />
{:else if failed}
  <p class="note">This screen didn't load — it will try again next time you open the app.</p>
{/if}

<style>
  .note {
    padding: var(--space-5) var(--space-4);
    font-size: 15px;
    color: var(--fg-dim);
  }
</style>

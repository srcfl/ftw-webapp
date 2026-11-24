<!--
  Restart — ask this box to come back up, from the phone.

  Not a setting, and not on the iPhone: a recovery act on the box Settings
  names, for a device stuck after a blip while the owner is not at home. It
  sits in the home's own group, under the box's version.

  Owner only, with a step-up, because the box prices POST /api/restart
  as configure. A viewer is shown nothing. An old box without the
  passthrough is shown nothing — the session cannot carry the route.

  Confirm before sending. A stray tap that bounced the process would
  drop every phone for a minute.

  Draws rows only, so it sits inside the group that holds it.
-->
<script lang="ts">
  import { callBox, BoxApiError } from '$lib/state/box-api'
  import Row from '$lib/ui/Row.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  /** From contract/registry.yaml. Absent means this box has no passthrough. */
  const CAP_PASSTHROUGH = 'api.passthrough'

  const canAsk = $derived(site.canConfigure && site.session.caps.has(CAP_PASSTHROUGH))

  type Stage = 'idle' | 'confirming' | 'restarting'
  let stage = $state<Stage>('idle')
  let error = $state<string | null>(null)

  async function restart(): Promise<void> {
    if (stage === 'restarting') return
    error = null
    stage = 'restarting'
    try {
      await callBox<{ status?: unknown }>(site, { method: 'POST', path: '/api/restart' })
    } catch (err) {
      stage = 'idle'
      error = err instanceof BoxApiError ? err.help : "That didn't work. Nothing has changed."
    }
  }
</script>

{#if site.heardFromBox && canAsk}
  {#if stage === 'confirming'}
    <Row>
      <span class="ask">
        <strong>Restart the box?</strong>
        <span class="dim">
          Devices keep running on their own until it comes back, usually within a minute. This phone
          reconnects by itself.
        </span>
      </span>
    </Row>
    <Row label="Restart now" tone="alarm" onclick={() => void restart()} />
    <Row label="Cancel" onclick={() => (stage = 'idle')} />
  {:else if stage === 'restarting'}
    <Row icon="restart" label="Restarting" sub="Your box is coming back on its own. This usually takes a minute." />
  {:else}
    <Row icon="restart" label="Restart the box" onclick={() => (stage = 'confirming')} />
  {/if}
  {#if error}
    <Row><span class="problem">{error}</span></Row>
  {/if}
{/if}

<style>
  .ask {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 15px;
    line-height: 1.4;
  }

  .ask strong {
    font-size: 16px;
    font-weight: 600;
  }

  .dim {
    color: var(--fg-dim);
  }

  .problem {
    font-size: 15px;
    color: var(--alarm);
  }
</style>

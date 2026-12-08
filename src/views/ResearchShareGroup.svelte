<!--
  Settings › sharing with research: the owner's switch, how many days have
  gone, the research id while sharing, and what goes. On is one tap. Off asks
  first. A box under the old promise deletes every day it sent when it stops,
  and the confirm says so. Any other box keeps those days, and the confirm
  gives the id to email for their deletion: the box forgets it on stop.

  A partner who controls the site keeps it off: the switch cannot be turned
  on. A home already sharing can always stop, partner or not, as on the
  iPhone. A viewer, and a box without the route, see nothing.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import { BoxApiError } from '$lib/state/box-api'
  import {
    RESEARCH_URL,
    RESEARCH_WORDS as W,
    researchShare,
    factLine,
    stopConfirm,
  } from '$lib/state/research-share.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  let { site }: { site: SiteStore } = $props()

  // svelte-ignore state_referenced_locally
  const research = researchShare(site)

  // Read once each time an owner's session starts streaming. Derived first:
  // the session changes with every frame, and the read must not.
  const streamingOwner = $derived(site.session.phase === 'streaming' && site.canConfigure)
  $effect(() => {
    if (streamingOwner) untrack(() => void research.load())
  })

  const allowed = $derived(research.share?.allowed ?? false)
  /** Turned on only where the home may share; turned off always. */
  const movable = $derived((allowed || (research.share?.sharing ?? false)) && !research.busy)
  /** What the switch shows: the box's answer, or the owner's tap while it is
   *  on its way or waiting for the confirm. */
  let on = $derived(research.share?.sharing ?? false)
  let confirming = $state(false)
  let problem = $state<string | null>(null)

  async function send(sharing: boolean): Promise<void> {
    problem = null
    try {
      await research.answer(sharing)
    } catch (err) {
      problem = err instanceof BoxApiError ? err.help : "That didn't work. Nothing has changed."
    }
    on = research.share?.sharing ?? false
  }

  function flip(): void {
    on = !on
    problem = null
    confirming = !on
    // Back on during the confirm is a Cancel: the box is still sharing.
    if (on && !research.share?.sharing) void send(true)
  }

  function stop(): void {
    confirming = false
    void send(false)
  }

  function keep(): void {
    confirming = false
    on = true
  }
</script>

{#if research.rowShown && research.share}
  <Group>
    <Row
      label={W.toggle}
      toggle={{ checked: on, onchange: flip }}
      disabled={!movable}
      testid="settings-research"
    />
    {#if confirming}
      {@const ask = stopConfirm(research.share)}
      <Row>
        <span class="ask">{ask.title}</span>
        {#if ask.message}<span class="more selectable">{ask.message}</span>{/if}
      </Row>
      <Row label={ask.button} tone="alarm" onclick={stop} />
      <Row label={W.cancel} onclick={keep} />
    {/if}
    {#snippet footer()}
      {#if research.share}<p>{factLine(research.share)}</p>{/if}
      {#if research.share?.sharing && research.share.researchId}
        <p>{W.researchId} <span class="id selectable">{research.share.researchId}</span></p>
      {/if}
      <p><a href={RESEARCH_URL} target="_blank" rel="noopener noreferrer">{W.whatGoes}</a></p>
      {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    {/snippet}
  </Group>
{/if}

<style>
  .ask {
    font-size: 15px;
    line-height: 1.4;
    color: var(--fg-dim);
  }

  .more {
    font-size: 13px;
    line-height: 1.4;
    color: var(--fg-dim);
    overflow-wrap: anywhere;
  }

  /* The id an owner copies into an email: monospace, wrapped rather than
     cut. */
  .id {
    font-family: var(--mono);
    overflow-wrap: anywhere;
  }

  /* A link as Pair's terms line draws one: the app has no link colour. */
  a {
    color: var(--fg-dim);
    text-decoration: underline;
    text-decoration-color: var(--line);
    text-underline-offset: 3px;
  }

  .problem {
    color: var(--alarm);
  }
</style>

<!--
  The one-time ask to share this home's energy days with FTW research, at the
  top of Now, as the iPhone asks it.

  For the home's owner, until the owner answers. Either answer goes to the
  box, which keeps it, so the card never comes back on this phone or any
  other; the switch in Settings stays. Two buttons of equal weight and
  nothing chosen beforehand: saying no is as easy as saying yes (Fredrik,
  1 Dec 2026).

  Mounted by the shell while an owner's session streams, on every tab, and
  drawn only on Now.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { BoxApiError } from '$lib/state/box-api'
  import { RESEARCH_URL, RESEARCH_WORDS as W, researchShare } from '$lib/state/research-share.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    /** Now is the screen showing. */
    shown?: boolean
  }

  let { site, shown = true }: Props = $props()

  // svelte-ignore state_referenced_locally
  const research = researchShare(site)

  // Read once each time an owner's session starts streaming. Derived first:
  // the session changes with every frame, and the read must not.
  const streamingOwner = $derived(site.session.phase === 'streaming' && site.canConfigure)
  $effect(() => {
    if (streamingOwner) untrack(() => void research.load())
  })

  let problem = $state<string | null>(null)

  async function answer(sharing: boolean): Promise<void> {
    problem = null
    try {
      await (sharing ? research.answer(true) : research.decline())
    } catch (err) {
      problem = err instanceof BoxApiError ? err.help : "That didn't work. Nothing has changed."
    }
  }
</script>

{#if shown && research.askShown}
  <section class="ask" aria-labelledby="research-ask-title" data-testid="research-ask">
    <h2 id="research-ask-title">{W.title}</h2>
    <p>
      {W.body}
      <a href={RESEARCH_URL} target="_blank" rel="noopener noreferrer">{W.whatGoes}</a>
    </p>
    <div class="answers">
      <button type="button" disabled={research.busy} onclick={() => void answer(true)}>{W.share}</button>
      <button type="button" disabled={research.busy} onclick={() => void answer(false)}>{W.notNow}</button>
    </div>
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  </section>
{/if}

<style>
  /* Small, so Now keeps most of its page while the ask is up. */
  .ask {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    width: calc(100% - 2 * var(--space-4));
    max-width: 608px;
    margin: var(--space-2) auto var(--space-1);
    padding: 14px var(--space-4);
    background: var(--surface-raised);
    border-radius: var(--radius-lg);
  }

  h2 {
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--fg);
  }

  p {
    font-size: 14px;
    line-height: 1.4;
    color: var(--fg-dim);
  }

  /* A link as Pair's terms line draws one: the app has no link colour. */
  a {
    color: var(--fg);
    white-space: nowrap;
    text-decoration: underline;
    text-decoration-color: var(--line);
    text-underline-offset: 3px;
  }

  /* The same button twice: neither answer is the one the app wants. */
  .answers {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
    margin-top: 6px;
  }

  button {
    min-height: 40px;
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
    background: var(--surface-elevated);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
  }

  button:disabled {
    opacity: 0.45;
  }

  .problem {
    color: var(--alarm);
  }
</style>

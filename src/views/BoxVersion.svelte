<!--
  BoxVersion — what this box runs, and on a native box one button for a newer one.

  Not a setting. It sits on the Box screen beside Restart for the same reason:
  it is an act on the box this app is paired to, not a preference. The owner
  starts every update; nothing here updates by itself (Fredrik, 17 Nov 2026).

  Only a native box gets the button (Fredrik, 16 Nov 2026: an update inside
  Docker can go wrong). Docker and Home Assistant are told who updates FTW.
  A viewer sees the version and nothing to press.

  The rules and words are the iPhone app's (srcfl/ftw-app#198); the logic is in
  $lib/state/box-version, with tests.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import {
    BoxVersion,
    hostSentence,
    offerNewer,
    offerSentence,
    offerTarget,
    releaseBlocks,
    versionPieces,
  } from '$lib/state/box-version.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  // One per screen: it reads when the screen opens and follows a run while
  // the screen is on, and a run started elsewhere is found on the next open.
  // svelte-ignore state_referenced_locally
  const version = new BoxVersion(site)
  onDestroy(() => version.stop())

  $effect(() => {
    // Only the session's phase and the role drive this; what load reads
    // inside must not become a reason to run it again.
    void site.session.phase
    void site.canConfigure
    untrack(() => {
      version.sessionMoved()
      if (version.streaming) void version.load(60_000)
    })
  })

  const running = $derived(version.running)
  const offer = $derived(version.offer)
  const run = $derived(version.run)
  const target = $derived(offerTarget(offer))
  const newer = $derived(run?.outcome?.kind === 'done' ? null : offerNewer(offer))
  const check = $derived(version.phase.kind === 'native' ? version.phase.check : null)
  const notes = $derived(check && newer ? releaseBlocks(check.notes) : [])
  const showButton = $derived(target !== null && (run === null || run.outcome !== null))

  const GLYPH = { waiting: '○', now: '◉', done: '✓', failed: '✕' } as const

  /**
   * A tap on "A newer FTW is ready" lands here as #/home?version. The screen
   * then scrolls to the version once it is both drawn and shown: the shell
   * mounts a panel hidden and restores its scroll as it shows it, so the
   * scroll waits until the heading can be seen. A timer, not an animation
   * frame, since a window brought forward from a notification may not paint
   * frames yet.
   */
  const versionAsked = () => /^#\/home\?(?:.*&)?version(?:&|=|$)/.test(location.hash)
  let asked = $state(false)
  let heading = $state<HTMLElement | null>(null)
  onMount(() => {
    const read = () => {
      // Leaving for another screen drops a scroll still waiting.
      asked = versionAsked()
      // The notice may be newer than what the screen read: ask the box now.
      if (asked) void version.load(0)
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  })
  $effect(() => {
    const el = heading
    if (!asked || !el) return
    let tries = 0
    let timer = setTimeout(function look() {
      // The shell keeps this screen mounted when hidden; the address it was
      // asked with must still be the one shown.
      if (!versionAsked()) {
        asked = false
        return
      }
      if (el.offsetParent === null && ++tries < 60) {
        timer = setTimeout(look, 50)
        return
      }
      el.scrollIntoView({ block: 'start' })
      asked = false
      // The address goes back to the plain screen, so a reload does not jump.
      history.replaceState(null, '', location.pathname + location.search + '#/home')
    }, 50)
    return () => clearTimeout(timer)
  })
</script>

{#snippet words(text: string)}
  {#each versionPieces(text) as piece, i (i)}{#if piece.version}<span class="whole">{piece.text}</span>{:else}{piece.text}{/if}{/each}
{/snippet}

{#if running || site.heardFromBox}
  <hr />
  <h2 id="box-version" bind:this={heading}>FTW on your box</h2>
  <dl>
    {#if running}
      <div><dt>Runs now</dt><dd class="num whole">{running}</dd></div>
    {/if}
    {#if newer}
      <div><dt>Newer version</dt><dd class="num whole">{newer}</dd></div>
    {/if}
    {#if version.phase.kind === 'host' && version.phase.host.kind === 'homeAssistant' && version.phase.host.version}
      <div><dt>Home Assistant app</dt><dd class="num whole">{version.phase.host.version}</dd></div>
    {/if}
  </dl>

  {#if !version.canChange}
    <p>
      {site.heardFromBox ? "Updates are chosen by this home's owner." : 'Shown when your box is in reach.'}
    </p>
  {:else if version.phase.kind === 'askFirst'}
    <p>Your box wants to know it is you before it says whether a newer version exists.</p>
    <button class="quiet outline" disabled={version.busy} onclick={() => void version.checkWithProof()}>
      Check for a newer version
    </button>
  {:else if version.phase.kind === 'unknown'}
    <p>{version.streaming ? 'Reading your box…' : 'Shown when your box is in reach.'}</p>
  {:else if version.phase.kind === 'host'}
    <p>{hostSentence(version.phase.host)}</p>
  {:else if offer && run === null}
    <!-- Once a run has ended its headline says what runs; the offer's own
         sentence would say the same thing twice. -->
    <p>{@render words(offerSentence(offer, running ?? ''))}</p>
  {/if}

  {#if run}
    <p class="headline" aria-live="polite">{@render words(version.headline ?? '')}</p>
    <ol class="steps">
      {#each version.steps as step (step.n)}
        <li class={step.mark}>
          <span class="mark" aria-hidden="true">{GLYPH[step.mark]}</span>
          <span class="title">{step.title}</span>
          {#if step.detail}<span class="detail num">{step.detail}</span>{/if}
        </li>
      {/each}
    </ol>
    {#if run.outcome?.kind === 'failed' && run.outcome.message}
      <p class="said">The box said: {run.outcome.message}</p>
    {/if}
  {/if}

  {#if version.problem}
    <p class="problem">{@render words(version.problem)}</p>
  {/if}

  <!-- After the run, so a retry reads as the answer to how it ended. -->
  {#if showButton}
    <button
      class="primary"
      data-testid="version-update"
      disabled={version.busy || !version.streaming}
      onclick={() => void version.update()}
    >
      {offer?.kind === 'retry' ? 'Try this version again' : 'Update FTW'}
    </button>
  {/if}

  {#if notes.length > 0 && newer}
    <details>
      <summary><span>What's new in <span class="whole">{newer}</span></span></summary>
      <div class="notes">
        {#each notes as block, i (i)}
          {#if block.kind === 'heading'}
            <h3>{block.text}</h3>
          {:else if block.kind === 'item'}
            <p class="item">{block.text}</p>
          {:else}
            <p>{block.text}</p>
          {/if}
        {/each}
        {#if check?.notesUrl}
          <a href={check.notesUrl} target="_blank" rel="noopener noreferrer">Full release notes</a>
        {/if}
      </div>
    </details>
  {/if}
{/if}

<style>
  h2 {
    font-size: 17px;
    font-weight: 500;
    letter-spacing: -0.01em;
    margin-top: var(--space-2);
    scroll-margin-top: var(--space-6);
  }

  p {
    color: var(--fg-dim);
    max-width: 30rem;
  }

  dl {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: 100%;
    font-size: 13px;
  }

  dl div {
    display: flex;
    gap: var(--space-3);
    justify-content: space-between;
  }

  dt {
    color: var(--fg-muted);
  }

  dd {
    color: var(--fg-dim);
    text-align: right;
  }

  /* A version keeps to one line; the characters stay what someone copies. */
  .whole {
    white-space: nowrap;
  }

  .primary {
    min-height: 44px;
    padding: 0 var(--space-5);
    border-radius: var(--radius-sm);
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 500;
  }

  .primary:disabled {
    opacity: 0.5;
  }

  .quiet {
    color: var(--fg-dim);
    font-size: 14px;
  }

  .outline {
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    padding: 0 var(--space-4);
    min-height: 34px;
  }

  .headline {
    color: var(--fg);
  }

  .steps {
    width: 100%;
    max-width: 30rem;
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: 0;
    margin: 0;
    font-size: 14px;
  }

  .steps li {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    color: var(--fg-muted);
  }

  .steps .mark {
    font-family: var(--mono);
    width: 1.2em;
  }

  .steps .now {
    color: var(--fg);
  }

  .steps .now .mark {
    color: var(--live);
  }

  .steps .done {
    color: var(--fg-dim);
  }

  .steps .failed,
  .steps .failed .mark {
    color: var(--alarm);
  }

  .steps .detail {
    margin-left: auto;
    color: var(--fg-dim);
    font-size: 13px;
  }

  .said {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-muted);
  }

  .problem {
    color: var(--alarm);
  }

  details {
    width: 100%;
    max-width: 30rem;
    color: var(--fg-dim);
  }

  summary {
    cursor: pointer;
    min-height: 44px;
    display: flex;
    align-items: center;
    color: var(--fg-dim);
    font-size: 14px;
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding-bottom: var(--space-2);
  }

  .notes h3 {
    font-family: var(--mono);
    font-size: 11px;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
    font-weight: 400;
    margin-top: var(--space-2);
  }

  .notes .item {
    padding-left: var(--space-3);
    text-indent: calc(-1 * var(--space-3));
  }

  .notes .item::before {
    content: '· ';
  }

  .notes a {
    color: var(--accent);
    font-size: 14px;
  }

  hr {
    width: 100%;
    height: 1px;
    border: 0;
    background: var(--line-soft);
    margin: var(--space-3) 0 0;
  }
</style>

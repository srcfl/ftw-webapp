<!--
  Settings › FTW on your box: the version that runs and, on a box that
  updates itself, the newer one with its notes and one button. The box
  downloads, checks and restarts; this page follows each step and says what
  runs when it is back. The iPhone's page (srcfl/ftw-app#198), its rules and
  its words; the logic is in $lib/state/box-version, with tests.

  The owner starts every update; nothing here updates by itself (Fredrik,
  17 Nov 2026). Only a native box gets the button (16 Nov 2026: an update
  inside Docker can go wrong). Docker and Home Assistant are told who updates
  FTW. A viewer sees the version and nothing to press.

  The store is Settings', shared with the row that opens this page, so the
  row knows a run is under way. This page reads the box again when it opens:
  it is opened from "A newer FTW is ready", and that notice may be newer than
  the last read.
-->
<script lang="ts">
  import { onMount, untrack, type Snippet } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import {
    hostSentence,
    offerNewer,
    offerSentence,
    offerTarget,
    releaseBlocks,
    versionPieces,
    type BoxVersion,
  } from '$lib/state/box-version.svelte'

  interface Props {
    site: SiteStore
    version: BoxVersion
    /** More facts about the box, in a group after the version's own. */
    facts?: Snippet
  }

  let { site, version, facts }: Props = $props()

  onMount(() => void version.load(0))

  $effect(() => {
    // Only the session's phase and the role drive this; what load reads
    // inside must not become a reason to run it again. Back after the
    // restart, the store reads the box's status at once.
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

  /** The sentence under what runs: what the box offers, or who updates FTW. */
  const sentence = $derived.by((): string | null => {
    if (!site.heardFromBox) return 'Shown when your box is in reach.'
    if (!version.canChange) return "Updates are chosen by this home's owner."
    switch (version.phase.kind) {
      case 'unknown':
        return version.streaming ? 'Reading your box…' : 'Shown when your box is in reach.'
      case 'askFirst':
        return 'Your box wants to know it is you before it says whether a newer version exists.'
      case 'host':
        return hostSentence(version.phase.host)
      case 'oldBox':
        return "Your box doesn't have that yet — it may be running older software."
      case 'native':
        // Once a run has ended its headline says what runs; the offer's own
        // sentence would say the same thing twice.
        return offer && run === null ? offerSentence(offer, running ?? '') : null
    }
  })

  const GLYPH = { waiting: '○', now: '◉', done: '✓', failed: '✕' } as const
</script>

{#snippet words(text: string)}
  {#each versionPieces(text) as piece, i (i)}{#if piece.version}<span class="whole">{piece.text}</span>{:else}{piece.text}{/if}{/each}
{/snippet}

<div class="page">
  <Group>
    <Row label="Runs now" value={running ?? "—"} />
    {#if newer}
      <Row label="Newer version" value={newer} />
    {/if}
    {#snippet footer()}
      {#if sentence}<p>{@render words(sentence)}</p>{/if}
      {#if version.phase.kind === 'host' && version.phase.host.kind === 'homeAssistant' && version.phase.host.version}
        <p class="faint">Home Assistant app <span class="whole">{version.phase.host.version}</span></p>
      {/if}
      {#if version.problem}<p class="problem">{@render words(version.problem)}</p>{/if}
    {/snippet}
  </Group>

  {#if run}
    <section class="run">
      <p class="headline" aria-live="polite">{@render words(version.headline ?? '')}</p>
      <Group>
        {#each version.steps as step (step.n)}
          <Row>
            <span class="step {step.mark}">
              <span class="mark" aria-hidden="true">{GLYPH[step.mark]}</span>
              <span class="title">{step.title}</span>
              {#if step.detail}<span class="detail num">{step.detail}</span>{/if}
            </span>
          </Row>
        {/each}
        {#snippet footer()}
          {#if run.outcome?.kind === 'failed' && run.outcome.message}
            <p class="said">The box said: {run.outcome.message}</p>
          {/if}
        {/snippet}
      </Group>
    </section>
  {/if}

  <!-- The one button, after the run so a retry reads as the answer to how
       it ended. None while a run is under way. -->
  {#if version.canChange && version.phase.kind === 'askFirst'}
    <Group>
      <Row
        label="Check for a newer version"
        tone="strong"
        disabled={version.busy || !version.streaming}
        onclick={() => void version.checkWithProof()}
      />
    </Group>
  {:else if showButton}
    <Group>
      <Row
        label={offer?.kind === 'retry' ? 'Try this version again' : 'Update FTW'}
        tone="strong"
        testid="version-update"
        disabled={version.busy || !version.streaming}
        onclick={() => void version.update()}
      />
    </Group>
  {/if}

  {#if notes.length > 0 && newer}
    <Group title={`What's new in ${newer}`}>
      <Row>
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
        </div>
      </Row>
      {#if check?.notesUrl}
        <Row label="Full release notes" href={check.notesUrl} />
      {/if}
    </Group>
  {/if}

  {#if facts}{@render facts()}{/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
  }

  /* A version keeps to one line; the characters stay what someone copies. */
  .whole {
    white-space: nowrap;
  }

  .faint {
    color: var(--fg-muted);
  }

  .problem {
    color: var(--alarm);
  }

  .run {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .headline {
    padding: 0 16px;
    font-size: 15px;
    color: var(--fg);
  }

  .step {
    display: flex;
    align-items: baseline;
    gap: 12px;
    width: 100%;
    color: var(--fg-dim);
  }

  .step .mark {
    width: 1.2em;
    font-family: var(--mono);
  }

  .step.waiting {
    color: var(--fg-muted);
  }

  .step.now {
    color: var(--fg);
  }

  .step.now .mark {
    color: var(--live);
  }

  .step.failed,
  .step.failed .mark {
    color: var(--alarm);
  }

  .step .detail {
    margin-left: auto;
    font-size: 14px;
    color: var(--fg-dim);
  }

  .said {
    font-family: var(--mono);
    font-size: 12px;
    color: var(--fg-muted);
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 4px 0;
    font-size: 15px;
    line-height: 1.4;
  }

  .notes h3 {
    margin-top: 4px;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 400;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-dim);
  }

  .notes .item {
    padding-left: var(--space-3);
    text-indent: calc(-1 * var(--space-3));
  }

  .notes .item::before {
    content: '• ';
    color: var(--fg-muted);
  }
</style>

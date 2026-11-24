<!--
  Settings › This phone › If you lose this phone: whether Sourceful holds a
  sealed copy of this home, so a new phone gets it back with the passkey
  alone. The web app's own; the iPhone has no sealed copy.

  Written as what it costs, not as a feature: someone who says no must be
  able to see that they are choosing today's behaviour, and someone who says
  yes must be able to see what they are moving.
-->
<script lang="ts">
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'

  interface Props {
    siteId: string | null
    /**
     * Whether Sourceful holds a copy, as this phone's row says. Read from the
     * row rather than asked of the service, because asking would cost a
     * passkey prompt to answer a question about a screen.
     */
    copyKept: boolean
  }

  let { siteId, copyKept = $bindable() }: Props = $props()

  /** 'working' while a prompt or a request is in flight. */
  let copyStage = $state<'idle' | 'working' | 'failed'>('idle')
  let copyProblem = $state('')

  /**
   * Ask Sourceful to hold a copy, or to stop holding one.
   *
   * The mark goes down first and comes back up if the write did not land, so
   * "Sourceful is holding a copy" on this page is never further ahead than
   * what is actually out there. One passkey prompt either way — the id and
   * the key come out of the same ceremony.
   */
  async function setCopyKept(on: boolean) {
    const id = siteId
    if (!id) return
    copyStage = 'working'
    copyProblem = ''
    try {
      const [{ markEscrowed, saveEscrowCopy }, { openVaultStore, unlockWrappingKey }] =
        await Promise.all([import('$lib/identity/escrow'), import('$lib/identity/vault')])
      await markEscrowed(id, on)
      const store = openVaultStore()
      const outcome = await saveEscrowCopy(store, await unlockWrappingKey(store))
      if (outcome === 'saved' || outcome === 'cleared') {
        copyKept = on
        copyStage = 'idle'
        return
      }
      await markEscrowed(id, !on)
      copyStage = 'failed'
      // Three endings and three sentences, because "try again when you're
      // online" is wrong and unanswerable for a phone with no passkey that can
      // seal anything.
      copyProblem =
        outcome === 'unsupported'
          ? 'This phone has no passkey that can seal a copy. Everything else works exactly as it does now.'
          : outcome === 'unreachable'
            ? "That didn't reach Sourceful. Your home works either way — try again when you're back online."
            : "That didn't work. Your home works either way. Try again."
    } catch (err) {
      await markEscrowedQuietly(id, !on)
      // A dismissed passkey sheet is not a fault and gets no error voice.
      copyStage = err instanceof DOMException && err.name === 'NotAllowedError' ? 'idle' : 'failed'
      if (copyStage === 'failed') copyProblem = "That didn't work. Try again."
    }
  }

  async function markEscrowedQuietly(id: string, on: boolean) {
    try {
      const { markEscrowed } = await import('$lib/identity/escrow')
      await markEscrowed(id, on)
    } catch {
      // The mark is this device's belief about a copy; a stale one costs a
      // wrong sentence on this page and is put right by the next attempt.
    }
  }
</script>

<div class="page">
  <Group>
    {#if copyKept}
      <Row>
        <span class="said">
          Sourceful holds a sealed copy it cannot open, with an opaque id and nothing beside it. A new
          phone gets this home back with your passkey alone.
        </span>
      </Row>
      <Row>
        <span class="said dim">
          Which also means your passkey is enough to open this home, on any device that can pass Face ID
          for it.
        </span>
      </Row>
      <Row
        label={copyStage === 'working' ? 'Removing the copy' : 'Remove the copy'}
        tone="alarm"
        disabled={copyStage === 'working'}
        onclick={() => void setCopyKept(false)}
      />
    {:else}
      <Row>
        <span class="said">
          No sealed recovery copy is saved for this home right now. Sourceful can hold that copy without
          opening it, with an opaque id and nothing beside it, so a new phone gets this home back with your
          passkey.
        </span>
      </Row>
      <Row>
        <span class="said dim">
          The cost: your passkey is then enough to open this home, on any device that can pass Face ID for
          it. Nothing is saved unless you ask.
        </span>
      </Row>
      <Row
        label={copyStage === 'working' ? 'Saving a sealed copy' : 'Keep a sealed copy'}
        tone="strong"
        disabled={copyStage === 'working'}
        onclick={() => void setCopyKept(true)}
      />
    {/if}
    {#snippet footer()}
      {#if copyStage === 'failed'}<p class="problem">{copyProblem}</p>{/if}
    {/snippet}
  </Group>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
  }

  .said {
    font-size: 15px;
    line-height: 1.4;
  }

  .dim {
    color: var(--fg-dim);
  }

  .problem {
    color: var(--alarm);
  }
</style>

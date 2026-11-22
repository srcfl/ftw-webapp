<!--
  Settings › This phone › Remove this phone: what the app deletes here, and
  how the owner takes the phone off the box. The iPhone's page and words.

  The two halves of leaving are kept apart on purpose. Removing clears this
  phone; it does not tell the box to stop trusting it. Nothing on the wire can
  say that, and a removal that only worked while the box was reachable would
  not be one — a phone is most often given away exactly where its box is not.
  So the page says which half it does and where the other half is carried
  out, rather than implying it has done both.

  The sealed copy, when Sourceful holds one, stays where it is. It is locked
  to this household's passkey, so keeping it is the way back, not a leak;
  removing it is its own deliberate act, on If you lose this phone.
-->
<script lang="ts">
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'

  interface Props {
    /** Stop this home and clear it from this phone. The shell's. Rejects with
     * the home still on the phone and still working. */
    leave: () => Promise<void>
    /** The shell's word that the last removal failed; see Box.svelte. */
    stuck?: boolean
    /** The name the box gives this phone, worked out from its own key. */
    deviceId: string | null
    pairedAtMs: number | null
    /** Sourceful holds a sealed copy, so the passkey brings the home back. */
    copyKept: boolean
  }

  let { leave, stuck = false, deviceId, pairedAtMs, copyKept }: Props = $props()

  type Stage = 'idle' | 'confirming' | 'leaving' | 'stuck'
  // Read once, on purpose: the shell's word is about how this page opens.
  // svelte-ignore state_referenced_locally
  let stage = $state<Stage>(stuck ? 'stuck' : 'idle')

  /** The row on the box's Settings › FTW app page, which names each phone by
   * the first eight characters of its key. The box's page is in English, so
   * the name is too. */
  const nameOnBox = $derived(deviceId ? `Phone ${deviceId}` : null)

  const pairedOn = $derived(
    pairedAtMs === null
      ? null
      : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(pairedAtMs)
  )

  async function remove() {
    stage = 'leaving'
    try {
      await leave()
      // Nothing after this: the shell has replaced the home, and this page
      // goes with it.
    } catch {
      // The rows are still on the disk, so this phone is still paired and the
      // shell has put the home back.
      stage = 'stuck'
    }
  }
</script>

<div class="page">
  <Group>
    <Row>
      <span class="said">
        This deletes what FTW keeps on this phone: the key to your home, the pairing and the saved
        readings. Your box and everything on it stay as they are.
      </span>
    </Row>
    <Row>
      <span class="said dim">
        FTW has no account with Sourceful. Your box keeps a row for this phone until you remove it there.
      </span>
    </Row>
  </Group>

  {#if nameOnBox}
    <!-- What to check, not what is certainly there: a key that never
         finished pairing was never recorded, and a phone removed on the box
         already is gone from it. -->
    <Group title="On your box">
      <Row label="Your box calls this phone" value={nameOnBox} mono />
      <Row>
        <span class="step"><span class="n" aria-hidden="true">1</span>Open your box's local dashboard while on your home network.</span>
      </Row>
      <Row>
        <span class="step"><span class="n" aria-hidden="true">2</span>Go to Settings → FTW app.</span>
      </Row>
      <Row>
        <span class="step"><span class="n" aria-hidden="true">3</span><span>Choose Remove next to <span class="num">{nameOnBox}</span>.</span></span>
      </Row>
      {#snippet footer()}
        <p>Once it is gone there, the box no longer lets this phone in. Do it before or after the step below.</p>
      {/snippet}
    </Group>
  {/if}

  <Group title="On this phone">
    {#if pairedOn}
      <Row label="Paired" value={pairedOn} />
    {/if}
    {#if stage === 'confirming'}
      <Row>
        <span class="ask">
          <strong>Remove this phone?</strong>
          <span class="dim">
            {copyKept
              ? 'FTW forgets your home on this phone. The sealed copy stays, so your passkey brings it back.'
              : 'FTW forgets your home on this phone. To come back, scan a new pairing QR from your box.'}
          </span>
        </span>
      </Row>
      <Row label="Remove" tone="alarm" onclick={() => void remove()} />
      <Row label="Cancel" onclick={() => (stage = 'idle')} />
    {:else if stage === 'leaving'}
      <Row label="Removing this phone" disabled onclick={() => {}} />
    {:else if stage === 'stuck'}
      <Row>
        <span class="ask">
          <strong>That didn't finish</strong>
          <span class="dim">Your home is still on this phone and still works. Try again.</span>
        </span>
      </Row>
      <Row label="Try again" tone="alarm" onclick={() => (stage = 'confirming')} />
    {:else}
      <Row label="Remove from this phone" tone="alarm" onclick={() => (stage = 'confirming')} />
    {/if}
    {#snippet footer()}
      <p>
        If you made a passkey for FTW, it stays in your password manager, where you can delete it. Keep
        it if another device of yours still uses FTW.
      </p>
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

  .step {
    display: flex;
    align-items: baseline;
    gap: 12px;
    font-size: 15px;
  }

  .n {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 22px;
    height: 22px;
    border: 1.5px solid var(--fg-dim);
    border-radius: 50%;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-dim);
    transform: translateY(4px);
  }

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
</style>

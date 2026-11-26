<!--
  "Which car?", as the iPhone asks it: one button per car the box offers and
  "None of these". One tap names the plug-in's car with session.car.set; the
  receipt under it says how far the box has confirmed it, in room of its own.
-->
<script lang="ts">
  import Receipt from '$lib/ui/Receipt.svelte'
  import { carName } from '$lib/format/car'
  import { chargerName, choiceReceipt, choiceText, choicesFor } from '$lib/format/cars'
  import type { Loadpoint } from '$lib/format/ev'
  import type { CarStore } from '$lib/state/car.svelte'

  interface Props {
    lp: Loadpoint
    store: CarStore
    canChoose: boolean
  }

  let { lp, store, canChoose }: Props = $props()

  const choices = $derived(choicesFor(lp, store.cars))
  const step = $derived(store.choice[lp.id] ?? null)
  const said = $derived(step ? choiceText(step, store.cars) : null)
  const sending = $derived(step !== null && step.result === null)
</script>

<section class="which" aria-label="Which car?" data-testid="car-which">
  <h2 class="kicker">Which car?</h2>
  <p class="ask">Which car is on {chargerName(lp)}?</p>
  {#if canChoose}
    <div class="chips" role="group" aria-label="Which car?">
      {#each choices as c (c.id)}
        <button type="button" class="pill" class:ink={step?.carId === c.id} aria-pressed={step?.carId === c.id} disabled={sending}
          onclick={() => void store.choose(lp, c.id)}>{carName(c)}</button>
      {/each}
      <button type="button" class="pill" class:ink={step?.carId === ''} aria-pressed={step?.carId === ''} disabled={sending}
        onclick={() => void store.choose(lp, null)}>None of these</button>
    </div>
    <p class="foot">Until you choose, FTW charges it as a visitor's car, from spare solar.</p>
  {:else}
    <p class="foot">Tap the car so FTW plans for its level and goal.</p>
  {/if}
  <Receipt receipt={step ? choiceReceipt(step) : null} text={said?.text ?? ''} tone={said?.tone ?? 'working'} />
</section>

<style>
  .which {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: var(--space-4) 0 var(--space-2);
  }

  .kicker {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--fg-muted);
  }

  .ask {
    font-size: 18px;
    font-weight: 600;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .pill {
    min-height: 44px;
    padding: 6px 16px;
    border-radius: var(--radius-pill);
    background: var(--surface-raised);
    color: var(--fg);
    font-size: 16px;
    font-weight: 600;
    transition: background var(--motion-fast) var(--ease), color var(--motion-fast) var(--ease);
  }

  .pill.ink {
    background: var(--fg);
    color: var(--surface);
  }

  .pill:disabled:not(.ink) {
    opacity: 0.5;
  }

  .foot {
    font-size: 13px;
    color: var(--fg-dim);
  }
</style>

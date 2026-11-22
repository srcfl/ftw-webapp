<!--
  What a person can change, at the foot of the plan: the price the plan
  stands on, the car's goal and the mode, and while the plan runs its style
  as a scale with five stops. The iPhone's PriceRow and Levers.

  The mode row is the one place the mode changes: it opens the mode sheet,
  and while a change is on its way it says what the box answered. A viewer
  who may not change the mode reads a plain row with no chevron.
-->
<script lang="ts">
  import { untrack, type Component } from 'svelte'
  import ModeSheet from './ModeSheet.svelte'
  import StyleScale from './StyleScale.svelte'
  import { goalWords } from '$lib/format/car-row'
  import { isPlan } from '$lib/format/mode-words'
  import type { Loadpoint } from '$lib/format/ev'
  import type { PlanStore } from '$lib/state/plan.svelte'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    plan: PlanStore
    /** The home's chargers; the first one's goal is the car row's. */
    points: readonly Loadpoint[]
    /** "93.0" and "öre/kWh", the price now; null with none. */
    price: { figure: string; perKwh: string } | null
    /** "New plan 16:53: …", after a change, until the next plan. */
    moved?: string | null
  }

  let { site, plan, points, price, moved = null }: Props = $props()

  const car = $derived(points[0] ?? null)
  /** The scale stands in for the style while the plan runs and this phone may change it. */
  const showsScale = $derived(plan.canControl && plan.prefs !== null && isPlan(plan.shownMode))
  const label = $derived(showsScale ? 'Plan' : plan.label)
  const value = $derived(plan.outcome?.text ?? label)

  let choosing = $state(false)

  let carOpen = $state<string | null>(null)
  let EvPanel = $state<Component<{ site: SiteStore; onclose: () => void; loadpointId?: string | null }> | null>(null)
  function openCar(id: string) {
    carOpen = id
    if (!EvPanel) void import('$views/EvPanel.svelte').then((m) => (EvPanel = m.default))
  }
</script>

<section class="levers" aria-label="What you can change">
  {#if price}
    <a class="row price" href="#/price" data-testid="plan-price">
      <span class="kicker">Electricity price</span>
      <span class="value"><span class="fig">{price.figure}</span> <span class="unit">{price.perKwh}</span></span>
      <svg class="chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>
    </a>
  {/if}

  <div class="rows">
    {#if car}
      <button type="button" class="row" data-testid="plan-car" onclick={() => openCar(car.id)}>
        <span class="kicker">Car</span>
        <span class="value">{car.schedule ? goalWords(car.schedule) : 'No goal'}</span>
        <svg class="chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>
      </button>
    {/if}
    {#if label}
      {#if plan.canControl}
        <button
          type="button"
          class="row mode"
          data-testid="plan-mode"
          aria-haspopup="dialog"
          aria-label="Mode: {value}. Change mode"
          disabled={!plan.heardFromBox}
          onclick={() => (choosing = true)}
        >
          <span class="kicker">Mode</span>
          <span class="value" data-tone={plan.outcome?.tone}>{value}</span>
          <svg class="updown" viewBox="0 0 10 16" aria-hidden="true"><path d="m1.5 5.5 3.5-3.5 3.5 3.5M1.5 10.5 5 14l3.5-3.5" /></svg>
        </button>
      {:else}
        <div class="row" data-testid="plan-mode">
          <span class="kicker">Mode</span>
          <span class="value">{value}</span>
        </div>
      {/if}
    {/if}
  </div>

  {#if showsScale}
    <div class="scale"><StyleScale {plan} testid="plan-style-scale" /></div>
  {/if}
</section>

{#if choosing}
  <ModeSheet {plan} {moved} onclose={() => (choosing = false)} />
{/if}

{#if carOpen && EvPanel}
  <EvPanel {site} loadpointId={carOpen} onclose={() => (carOpen = null)} />
{/if}

<style>
  .levers {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }

  .rows {
    display: flex;
    flex-direction: column;
  }

  .rows > :global(* + *) {
    border-top: 1px solid var(--line-soft);
  }

  .row {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    width: 100%;
    min-height: 44px;
    padding: 10px 0;
    text-align: left;
    color: var(--fg);
    text-decoration: none;
  }

  .row:disabled {
    cursor: default;
  }

  .kicker {
    flex: 1;
    font-family: var(--mono);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--fg-dim);
    white-space: nowrap;
  }

  .value {
    font-size: 15px;
    font-weight: 600;
    text-align: right;
    color: var(--fg);
  }

  .value[data-tone='failed'],
  .value[data-tone='warning'] {
    color: var(--alarm);
  }

  .price .value {
    font-weight: 500;
    white-space: nowrap;
  }

  .fig {
    font-size: 15px;
    font-variant-numeric: tabular-nums;
  }

  .unit {
    font-size: 11px;
    font-weight: 400;
    color: var(--fg-muted);
  }

  .chevron,
  .updown {
    flex: none;
    align-self: center;
    fill: none;
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .chevron {
    width: 7px;
    height: 12px;
    stroke: var(--fg-muted);
  }

  .updown {
    width: 10px;
    height: 16px;
    stroke: var(--fg);
  }
</style>

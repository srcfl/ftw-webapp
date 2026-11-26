<!--
  Settings › Price shown, as the iPhone has it: with or without the grid fee
  and tax, with or without VAT, for every price on this device. The footer
  names what is shown, so a price is never read under the wrong name, and
  says so when the box keeps its VAT rate to itself.
-->
<script lang="ts">
  import Group from './Group.svelte'
  import Row from './Row.svelte'
  import { PRICE_SHOWN_WORDS, settingsLabel } from '$lib/format/price-shown'
  import { priceShown } from '$lib/state/price-shown.svelte'

  const said = $derived(settingsLabel(priceShown.choice, priceShown.heardVat))
</script>

<Group title={PRICE_SHOWN_WORDS.title}>
  <Row
    label={PRICE_SHOWN_WORDS.fees}
    toggle={{ checked: priceShown.fees, onchange: () => priceShown.setFees(!priceShown.fees) }}
    testid="settings-price-fees"
  />
  <Row
    label={PRICE_SHOWN_WORDS.vat}
    toggle={{ checked: priceShown.vat, onchange: () => priceShown.setVat(!priceShown.vat) }}
    testid="settings-price-vat"
  />
  {#snippet footer()}
    <p class="label">{said.label}</p>
    {#if said.unsaid}<p>{PRICE_SHOWN_WORDS.unsaid}</p>{/if}
  {/snippet}
</Group>

<style>
  .label {
    font-family: var(--mono);
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0.05em;
    color: var(--fg-muted);
    line-height: 1;
  }
</style>

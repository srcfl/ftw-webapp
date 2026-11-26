<!--
  Settings › Cars, as the iPhone's CarsSettingsView: the owner's cars, each
  with its level and where it is, into its own page, and a way to add one.
  Each car's page opens its goal, also for a car that is away, then its name,
  its battery's size, the sources that report its level, and removing it.
  The box keeps the list; each change is one command (car.add, car.update,
  car.remove), and the list is read again after it. Only the owner changes
  it; anyone else reads it.

  Its pages sit under #/settings/cars: the list, `new`, and each car by id,
  so the browser's back works between them.
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import PageBar from '$lib/ui/PageBar.svelte'
  import GoalSheet from './GoalSheet.svelte'
  import { CarStore } from '$lib/state/car.svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { householdZone } from '$lib/state/status-line'
  import { CAR_KWH_MAX, CAR_KWH_MIN, NO_GOAL, carName, carSchedule, goalLine, type Car } from '$lib/format/car'
  import { NEW_CAR, carListLine, editText, sourceChoices } from '$lib/format/cars'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import type { SiteStore } from '$lib/state/site.svelte'

  interface Props {
    site: SiteStore
    /** Back from the list to Settings. */
    back: () => void
  }

  let { site, back }: Props = $props()

  const store = new CarStore(untrack(() => site))
  onDestroy(() => store.destroy())
  askWhenLive(
    untrack(() => site),
    () => (site.documentVisible && site.session.caps.has(CAP_API_PASSTHROUGH) ? 'cars' : null),
    () => store.load()
  )
  const loaded = $derived(store.carsReadAt !== null)
  const zone = $derived(householdZone(site.session.box?.tz))

  // ---------- which page: the list, a new car, or one car ----------

  function subpage(): string | null {
    const m = /^#\/?settings\/cars\/([^/?]+)/.exec(location.hash)
    return m ? decodeURIComponent(m[1]!) : null
  }
  let open = $state<string | null>(subpage())
  /** The page was opened from the list, so back is the browser's. */
  let fromList = false
  $effect(() => {
    const read = () => {
      if (!/^#\/?settings\/cars(?:[/?]|$)/.test(location.hash)) return
      const next = subpage()
      fromList = open === null && next !== null
      open = next
    }
    addEventListener('hashchange', read)
    return () => removeEventListener('hashchange', read)
  })
  function up(): void {
    if (fromList) {
      fromList = false
      history.back()
      return
    }
    history.replaceState(history.state, '', `${location.pathname}${location.search}#/settings/cars`)
    open = null
  }
  const pageHash = (id: string) => `#/settings/cars/${encodeURIComponent(id)}`

  // ---------- the clock the ages read by ----------

  let now = $state(Date.now())
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(t)
  })

  // ---------- a car's page and the new car's ----------

  const car = $derived(open && open !== NEW_CAR ? store.car(open) : null)
  let name = $state('')
  let kwhText = $state('60')
  let seeded: string | null = null
  // Seeded once as a car's page opens, the page's own after that.
  $effect(() => {
    const c = car
    const key = open === NEW_CAR ? NEW_CAR : c?.id ?? null
    if (key === seeded || (open !== NEW_CAR && !c)) return
    seeded = key
    name = open === NEW_CAR ? '' : c!.name
    kwhText = open === NEW_CAR ? '60' : c!.capacityWh > 0 ? String(Math.round(c!.capacityWh / 100) / 10) : ''
    confirming = false
    editing = false
  })
  const kwh = $derived(Number(kwhText.replace(',', '.')))
  const sizeOk = $derived(Number.isFinite(kwh) && kwh >= CAR_KWH_MIN && kwh <= CAR_KWH_MAX)

  /** Only what changed goes to the box, so a rename never rewrites the battery's size. */
  function changes(c: Car): { name?: string; capacityWh?: number } {
    const out: { name?: string; capacityWh?: number } = {}
    if (name.trim() !== c.name) out.name = name.trim()
    const wh = Math.round(kwh * 1000)
    if (sizeOk && wh !== Math.round(c.capacityWh)) out.capacityWh = wh
    return out
  }

  let editing = $state(false)
  let confirming = $state(false)
  let adding = $state(false)

  async function add(): Promise<void> {
    adding = true
    await store.add(name, Math.round(kwh * 1000))
    adding = false
    if (store.edit[NEW_CAR]?.kind === 'saved') up()
  }

  async function remove(c: Car): Promise<void> {
    confirming = false
    await store.remove(c)
    if (store.edit[c.id]?.kind === 'removed') up()
  }

  function toggleSource(c: Car, source: string): void {
    const next = c.sources.includes(source) ? c.sources.filter((s) => s !== source) : [...c.sources, source]
    void store.update(c, { sources: next })
  }
</script>

{#snippet viewerNote()}
  <p>Only the home's owner can change the cars.</p>
{/snippet}

{#snippet editNote(key: string)}
  {@const e = store.edit[key]}
  {#if e}<p class:alarm={e.kind === 'failed'} role="status">{editText(e)}</p>{/if}
{/snippet}

{#snippet newCarNote()}{@render editNote(NEW_CAR)}{/snippet}

{#snippet carNote()}{#if car}{@render editNote(car.id)}{/if}{/snippet}

{#snippet goalNote()}
  {@const goalSave = car ? store.goalSaveOf(car.id) : null}
  {#if store.carsError}<p class="alarm">{store.carsError}</p>{/if}
  {#if goalSave && !editing}
    <p class:alarm={goalSave.kind === 'failed'} role="status">
      {goalSave.kind === 'failed' ? goalSave.help : goalSave.kind === 'saving' ? 'Saving the goal…' : goalSave.kind === 'removed' ? 'Goal removed.' : 'Goal saved. FTW is updating the plan.'}
    </p>
  {/if}
{/snippet}

{#snippet sizeField(disabled: boolean)}
  <label class="field">
    <!-- As wide as its figure, so the unit sits beside it. -->
    <input class="figure" type="text" inputmode="decimal" aria-label="Battery size" placeholder="60" {disabled}
      style:width="{Math.max(2, kwhText.length) + 0.6}ch" bind:value={kwhText} data-testid="car-settings-kwh" />
    <span class="unit">kWh</span>
    {#if !sizeOk}<span class="range">{CAR_KWH_MIN}–{CAR_KWH_MAX}</span>{/if}
  </label>
{/snippet}

<div class="cars">
  {#if open === null}
    <PageBar title="Cars" {back} />
    <Group footer={store.canEdit || !site.heardFromBox ? undefined : viewerNote}>
      {#each store.ordered as c (c.id)}
        <Row label={carName(c)} sub={carListLine(c, store.loadpoints.points, store.carsReadAt ?? now, Math.max(now, store.carsReadAt ?? 0), zone)}
          href={pageHash(c.id)} testid="settings-car-{c.id}" />
      {/each}
      {#if loaded && store.cars.length === 0}
        <Row><span class="dim">No car yet</span></Row>
      {/if}
    </Group>
    {#if store.carsError}<p class="note alarm">{store.carsError}</p>{/if}
    {#if store.canEdit}
      <Group footer={store.edit[NEW_CAR] ? newCarNote : undefined}>
        <Row icon="plus" label="Add a car" href={pageHash(NEW_CAR)} testid="settings-cars-add" />
      </Group>
    {/if}
  {:else if open === NEW_CAR}
    <PageBar title="Add a car" back={up} />
    <Group title="Name">
      <label class="field">
        <input type="text" aria-label="Name" placeholder="New car" autocapitalize="words" bind:value={name} data-testid="car-add-name" />
      </label>
    </Group>
    <Group title="Battery size">{@render sizeField(false)}</Group>
    <Group footer={store.edit[NEW_CAR]?.kind === 'failed' && !adding ? newCarNote : undefined}>
      <Row label={adding ? 'Adding…' : 'Add'} tone="strong" disabled={adding || !name.trim() || !sizeOk || !store.canEdit}
        onclick={() => void add()} testid="car-add-save" />
    </Group>
  {:else if car}
    {@const canEdit = store.canEdit}
    {@const choices = sourceChoices(car, store.cars, store.loadpoints.points, site.session.sources.keys())}
    {@const change = changes(car)}
    {@const goalSave = store.goalSaveOf(car.id)}
    <PageBar title={carName(car)} back={up} />

    <Group title="Goal" footer={store.carsError || (goalSave && !editing) ? goalNote : undefined}>
      <Row onclick={() => (editing = true)} disabled={!store.canControl} testid="car-settings-goal">
        <span>{car.goal ? goalLine(carSchedule(car.goal)) : NO_GOAL}</span>
        {#snippet trailing()}
          {#if store.canControl}<svg class="chevron" viewBox="0 0 8 14" aria-hidden="true"><path d="m1.5 1.5 5 5.5-5 5.5" /></svg>{/if}
        {/snippet}
      </Row>
    </Group>

    <Group title="Name">
      <label class="field">
        <input type="text" aria-label="Name" autocapitalize="words" disabled={!canEdit} bind:value={name} data-testid="car-settings-name" />
      </label>
    </Group>

    {#if canEdit || car.capacityWh > 0}
      <Group title="Battery size">{@render sizeField(!canEdit)}</Group>
    {/if}

    {#if canEdit}
      <Group footer={store.edit[car.id] ? carNote : undefined}>
        <Row label="Save" tone="strong" testid="car-settings-save"
          disabled={(change.name === undefined && change.capacityWh === undefined) || !name.trim() || !sizeOk || store.edit[car.id]?.kind === 'saving'}
          onclick={() => void store.update(car, change)} />
      </Group>
    {/if}

    {#if canEdit || car.sources.length > 0}
      <Group title="Level sources" footer={car.sources.length === 0 && choices.length > 0 ? noSource : undefined}>
        {#each choices as source (source)}
          <Row label={source} mono toggle={{ checked: car.sources.includes(source), onchange: () => toggleSource(car, source) }}
            disabled={!canEdit || store.edit[car.id]?.kind === 'saving'} />
        {/each}
        {#if choices.length === 0}
          <Row><span class="dim">No source reports this car's level yet.</span></Row>
        {/if}
      </Group>
    {/if}

    {#if canEdit}
      <Group>
        {#if confirming}
          <Row>
            <span class="ask">
              <strong>Remove {carName(car)}?</strong>
              <span class="dim">FTW forgets the car and its goal. A session on it becomes a visitor's.</span>
            </span>
          </Row>
          <Row label="Remove" tone="alarm" onclick={() => void remove(car)} testid="car-settings-remove-yes" />
          <Row label="Cancel" onclick={() => (confirming = false)} />
        {:else}
          <Row label="Remove this car" tone="alarm" disabled={store.edit[car.id]?.kind === 'saving'} onclick={() => (confirming = true)} testid="car-settings-remove" />
        {/if}
      </Group>
    {/if}

    {#if editing}
      <GoalSheet
        schedule={car.goal ? carSchedule(car.goal) : null}
        {zone}
        save={goalSave}
        onsave={(socPct, clock, recurring, days) => store.saveGoal(null, car, socPct, clock, recurring, days)}
        onremove={() => store.removeGoal(null, car)}
        onclose={() => (editing = false)}
      />
    {/if}
  {:else}
    <PageBar title="Car" back={up} />
    <p class="note">{loaded ? 'FTW no longer has this car.' : ''}</p>
  {/if}
</div>

{#snippet noSource()}
  <p>No source reports this car's level yet.</p>
{/snippet}

<style>
  .cars {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
  }

  .note {
    padding: 0 16px;
    font-size: 15px;
    color: var(--fg-dim);
  }

  .dim {
    color: var(--fg-dim);
  }

  .alarm {
    color: var(--alarm);
  }

  .chevron {
    flex: none;
    width: 8px;
    height: 14px;
    fill: none;
    stroke: var(--fg-muted);
    stroke-width: 1.8;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  /* A field on its card, as the iPhone's form row. */
  .field {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-height: 50px;
    padding: 10px 16px;
  }

  .field input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    font-size: 16px;
    color: var(--fg);
    outline: none;
  }

  .field input:disabled {
    color: var(--fg-dim);
  }

  .field input.figure {
    flex: 0 1 auto;
    font-family: var(--num);
    font-size: 22px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .unit {
    font-size: 16px;
    font-weight: 600;
    color: var(--fg-dim);
  }

  .range {
    margin-left: auto;
    font-size: 13px;
    color: var(--alarm);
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

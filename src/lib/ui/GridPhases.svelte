<!--
  The grid's one extra row, as the iPhone's GridPhasesRow: L1, L2 and L3 as
  10-cell meters against the main fuse, each with its current, and the phase
  nearest the fuse a weight heavier. Absent when the box reports no phase
  currents: an estimate is not a reading. While the phases are not live the
  row keeps its room and shows no number.
-->
<script lang="ts">
  import type { FuseView } from '$lib/state/flow'

  let { fuse, live }: { fuse: FuseView; live: boolean } = $props()

  /** The phase nearest the fuse, the first of equals, while live. */
  const nearest = $derived(
    live ? fuse.phases.reduce((b, p, i) => (p.pct > fuse.phases[b]!.pct ? i : b), 0) : -1
  )
</script>

<section class="phases" aria-label="Phases against the fuse">
  <p class="kicker">PHASES · FUSE {Math.round(fuse.maxAmps)} A</p>
  <div class="meters">
    {#each fuse.phases as phase, i (phase.label)}
      <div class="phase" class:nearest={i === nearest}>
        <p><span class="name">{phase.label}</span> <span class="amps">{live ? `${Math.abs(phase.amps).toFixed(1)} A` : '—'}</span></p>
        <!-- A cell for each tenth of the fuse. -->
        <div class="cells" class:live aria-hidden="true">
          {#each { length: 10 } as _, c (c)}
            <span class:lit={c < Math.round(phase.pct / 10)}></span>
          {/each}
        </div>
      </div>
    {/each}
  </div>
</section>

<style>
  .phases {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kicker {
    font-family: var(--mono);
    font-size: 10.5px;
    letter-spacing: 0.05em;
    color: var(--fg-muted);
  }

  .meters {
    display: flex;
    gap: var(--space-4);
  }

  .phase {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }

  .phase p {
    white-space: nowrap;
  }

  .name {
    font-family: var(--mono);
    font-size: 13px;
    color: var(--fg-dim);
  }

  .amps {
    font-size: 14px;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }

  .nearest .name {
    font-weight: 700;
    color: var(--fg);
  }

  .nearest .amps {
    font-weight: 600;
  }

  .cells {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 1.2px;
    max-width: 96px;
    height: 4px;
  }

  .cells span {
    border-radius: 0.75px;
    background: color-mix(in oklab, var(--fg) 12%, transparent);
  }

  .cells span.lit {
    background: var(--fg-muted);
  }

  .cells.live span.lit {
    background: var(--energy-import);
  }
</style>

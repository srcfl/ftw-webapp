<!--
  Settings, the fourth tab: the iPhone's list, in its order. The home's name
  over its cars and the box's version, access, notifications, this phone, the price
  shown, the look, and what FTW is. Each row opens a page; the page's address is under
  #/settings, so the browser's back works and a notice can open one.

  This screen used to be "Your FTW Box", one long page that was not to become
  a settings screen. The iPhone took a Settings tab (xorath, 11 Nov 2026: a
  tab named Home was never opened), and the web app follows it (Fredrik,
  22 Nov 2026).

  Two things are the web app's own. Restart the box sits under the version:
  the iPhone has no restart, and the web app keeps it for a device stuck
  while its owner is away. And If you lose this phone, the sealed copy
  Sourceful can hold, sits beside Remove this phone, because it is the same
  question asked the other way.

  The home's name, this phone's name on the box and the pairing date come
  off this phone's own disk, so the screen can say which box this is when the
  box is out of reach — one of the reasons someone opens it.
-->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
  import type { SiteStore } from '$lib/state/site.svelte'
  import { boxFingerprint, pairedSites } from '$lib/identity/pairing'
  import { deviceIdOnBox, openVaultStore } from '$lib/identity/vault'
  import { BoxVersion, offerTarget } from '$lib/state/box-version.svelte'
  import { SettingsNav, settingsHash, type SettingsPage } from '$lib/state/settings-nav.svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import PageBar from '$lib/ui/PageBar.svelte'
  import AppearanceRow from '$lib/ui/AppearanceRow.svelte'
  import PriceShownGroup from '$lib/ui/PriceShownGroup.svelte'
  import About, { PRIVACY_URL } from '$views/About.svelte'
  import Access from '$views/Access.svelte'
  import CarsRow from '$views/CarsRow.svelte'
  import CarsSettings from '$views/CarsSettings.svelte'
  import BoxVersionPage from '$views/BoxVersion.svelte'
  import Notifications from '$views/Notifications.svelte'
  import Recovery from '$views/Recovery.svelte'
  import RemovePhone from '$views/RemovePhone.svelte'
  import Restart from '$views/Restart.svelte'

  interface Props {
    site: SiteStore
    /**
     * Stop this home and clear it from this phone.
     *
     * The shell's, not this screen's: the session and the feed have to be
     * stopped before the disk is touched, and this screen owns neither.
     * Rejects with the home still on the phone and still working.
     */
    leave: () => Promise<void>
    /**
     * The shell's word that the last removal failed.
     *
     * A failed leave tears every view down and puts the home back, this
     * screen included, so the failure cannot live in this screen's own
     * state — the instance that met it is gone. Opening on the same
     * sentence it would have shown beats a button pretending nothing
     * happened.
     */
    stuck?: boolean
  }

  let { site, leave, stuck = false }: Props = $props()

  const nav = new SettingsNav()
  // Read once, on purpose: the shell's word is about how this instance opens.
  // svelte-ignore state_referenced_locally
  if (stuck) nav.page = 'remove'
  onMount(() => nav.listen())

  const TITLES: Record<Exclude<SettingsPage, null>, string> = {
    cars: 'Cars',
    version: 'Version',
    notifications: 'Notifications',
    access: 'Access',
    recovery: 'If you lose this phone',
    remove: 'Remove this phone',
    about: 'About FTW',
  }

  // One store for the row and its page, so the row knows of a run the page
  // started. Settings reads at most every five minutes; the page sooner.
  // svelte-ignore state_referenced_locally
  const version = new BoxVersion(site)
  onDestroy(() => version.stop())
  $effect(() => {
    void site.session.phase
    void site.canConfigure
    untrack(() => {
      version.sessionMoved()
      if (version.streaming) void version.load(300_000)
    })
  })
  const ready = $derived(version.run === null ? offerTarget(version.offer) : null)

  let label = $state<string | null>(null)
  let fingerprint = $state<string | null>(null)
  let pairedAtMs = $state<number | null>(null)
  let deviceId = $state<string | null>(null)
  let copyKept = $state(false)

  $effect(() => {
    const id = site.siteId
    void (async () => {
      const [sites, listedAs] = await Promise.all([pairedSites(), deviceIdOnBox(openVaultStore())])
      deviceId = listedAs
      // Matched by id, and never falling back to whichever row comes first:
      // naming a different box, with its pairing date, is worse than naming
      // none — and the way out works either way.
      const row = sites.find((s) => s.siteId === id)
      if (!row) return
      label = row.label
      pairedAtMs = row.addedAtMs
      copyKept = row.escrow === true
      fingerprint = await boxFingerprint(row.boxStaticKey)
    })()
  })

  /** The label pairing gives a home that names none is Home, as on the
   * iPhone. */
  const homeName = $derived(label?.trim() || 'Home')

  function displayTimeZone(zone: string | null | undefined): string | null {
    const named = zone?.trim()
    if (!named || named.toLowerCase() !== 'local') return named ?? null
    return Intl.DateTimeFormat().resolvedOptions().timeZone || named
  }
  const timeZone = $derived(displayTimeZone(site.session.box?.tz))

  // A page opens at its top, and back returns to where the list was.
  let screen = $state<HTMLElement | null>(null)
  let listScroll = 0
  let shownPage: SettingsPage | undefined
  $effect.pre(() => {
    const page = nav.page
    const scroller = untrack(() => screen?.closest('main'))
    if (shownPage === null && page !== null && scroller) listScroll = scroller.scrollTop
  })
  $effect(() => {
    const page = nav.page
    const scroller = untrack(() => screen?.closest('main'))
    if (shownPage !== undefined && scroller) scroller.scrollTop = page === null ? listScroll : 0
    shownPage = page
  })
</script>

<section class="settings" bind:this={screen}>
  {#if nav.page === null}
    <Group title={homeName}>
      <CarsRow {site} />
      <Row icon="box" value={version.running} href={settingsHash('version')} testid="settings-version">
        <span>FTW on your box</span>
        {#if ready}<span class="sub"><span class="whole">{ready}</span> is ready</span>{/if}
      </Row>
      <Restart {site} />
    </Group>

    <Group title="Access">
      <Row icon="person-key" label="Phones" href={settingsHash('access')} />
    </Group>

    <Group>
      <Row icon="bell" label="Notifications" href={settingsHash('notifications')} />
    </Group>

    <Group title="This phone">
      <Row icon="key" label="If you lose this phone" href={settingsHash('recovery')} />
      <Row label="Remove this phone" tone="alarm" href={settingsHash('remove')} />
    </Group>

    <PriceShownGroup />

    <Group>
      <AppearanceRow />
    </Group>

    <Group>
      <Row icon="info" label="About FTW" href={settingsHash('about')} />
      <Row icon="hand" label="Privacy" href={PRIVACY_URL} />
      {#snippet footer()}
        <p>FTW {__APP_VERSION__}</p>
      {/snippet}
    </Group>
  {:else if nav.page === 'cars'}
    <!-- Its own bar: a car's page is titled with the car's name. -->
    <CarsSettings {site} back={() => nav.back()} />
  {:else}
    <PageBar title={TITLES[nav.page]} back={() => nav.back()} />
    {#if nav.page === 'version'}
      <BoxVersionPage {site} {version}>
        {#snippet facts()}
          {#if fingerprint || timeZone}
            <Group>
              {#if fingerprint}<Row label="Box" value={fingerprint} mono />{/if}
              {#if timeZone}<Row label="Time zone" value={timeZone} />{/if}
            </Group>
          {/if}
        {/snippet}
      </BoxVersionPage>
    {:else if nav.page === 'notifications'}
      <Notifications {site} />
    {:else if nav.page === 'access'}
      <Access {site} />
    {:else if nav.page === 'recovery'}
      <Recovery siteId={site.siteId} bind:copyKept />
    {:else if nav.page === 'remove'}
      <RemovePhone {leave} {stuck} {deviceId} {pairedAtMs} {copyKept} />
    {:else if nav.page === 'about'}
      <About />
    {/if}
  {/if}
</section>

<style>
  .sub {
    font-size: 13px;
    color: var(--fg-dim);
  }

  /* A version keeps to one line. */
  .whole {
    white-space: nowrap;
  }

  .settings {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
    max-width: 40rem;
    margin: 0 auto;
    padding: var(--space-4) var(--space-4) var(--space-7);
  }
</style>

<!--
  Settings › Notifications: whether this phone hears from this box when the
  app is closed, then the box's own choices, grouped as the iPhone groups
  them. The box decides when to send; these say which kinds it sends at all.

  Two halves. This phone's subscription is this phone's: allowing it writes
  the browser's record and the box's copy together, and turning it off
  removes both. The kinds and the box's own switch are the home's, one set
  for every owner's phone, as on the iPhone.

  The permission prompt runs inside the tap that asked for it, because iOS
  grants it nowhere else. That forces the order: permission first, box
  second. The history read doubles as the probe that finds an old box before
  the button is drawn, so that path is rarely met.

  A viewer's phone gets a sentence, not greyed-out controls: the box prices
  these routes as configuration, and drawing a button the box will refuse is
  the thing this app must not do.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { NotifyStore } from '$lib/state/notify.svelte'
  import { RULE_KINDS, KIND_GROUPS, KIND_LABELS, kindGroup } from '$lib/notify/kinds'
  import type { SiteStore } from '$lib/state/site.svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  /** From contract/registry.yaml. Absent means this box has no passthrough. */
  const CAP_PASSTHROUGH = 'api.passthrough'

  const notify = new NotifyStore(untrack(() => site))

  // What this phone already is: support and a live subscription. Local reads,
  // so nothing here waits on the box.
  void notify.check()

  const canManage = $derived(site.canConfigure && site.session.caps.has(CAP_PASSTHROUGH))

  // The reads on this page, asked while the session is live and again when it
  // comes back. They fill the rules document and the history — both priced
  // Read, so looking costs no ceremony — and on an old box answer
  // E_UNKNOWN_OP, which is what keeps the allow button off a box that would
  // refuse it. The rules are the home's, so they are read whether or not this
  // phone can take a push.
  askWhenLive(
    untrack(() => site),
    () => (canManage && !notify.oldBox ? 'push-history' : null),
    () => Promise.all([notify.loadHistory(), notify.loadRules()]).then(() => {})
  )

  /** What the switches show while a write is out: the kinds, and the box's
   * own switch. */
  let draft = $state<{ kinds: Record<string, boolean>; on: boolean } | null>(null)
  let writeStatus = $state('')
  let failed = $state(false)
  let writing = false
  let version = 0

  /** The box's document has been read, from the box or from this phone's
   * copy of its last answer. */
  const rulesKnown = $derived(notify.availableKinds.length > 0)
  const boxOn = $derived(draft?.on ?? notify.boxEnabled)

  function shown(kind: string): boolean {
    return (draft?.kinds ?? notify.rules)[kind] ?? false
  }

  function write(kinds: Record<string, boolean>, on: boolean): void {
    draft = { kinds, on }
    version++
    failed = false
    writeStatus = 'Saving…'
    void save()
  }

  /** One kind on or off. Turning one on is asking to hear it, so the box's
   * own switch goes on with it. */
  function toggle(kind: string): void {
    write({ ...(draft?.kinds ?? notify.rules), [kind]: !shown(kind) }, true)
  }

  function toggleBox(): void {
    write({ ...(draft?.kinds ?? notify.rules) }, !boxOn)
  }

  async function save(): Promise<void> {
    if (writing || draft === null) return
    writing = true
    failed = false
    writeStatus = 'Saving…'
    try {
      while (draft !== null) {
        const sentVersion = version
        const saved = await notify.saveRules({ ...draft.kinds }, draft.on)
        if (version !== sentVersion) continue
        if (!saved) {
          failed = true
          writeStatus = 'Not saved. Nothing changed on your box.'
          draft = null
          break
        }
        draft = null
        writeStatus = 'Saved'
      }
    } finally { writing = false }
  }

  const groups = $derived(
    KIND_GROUPS.map(({ group, title }) => ({
      title,
      kinds: RULE_KINDS.filter((kind) => kindGroup(kind) === group && notify.availableKinds.includes(kind)),
    })).filter((g) => g.kinds.length > 0)
  )

  function when(ms: number | null): string {
    if (ms === null || ms <= 0) return ''
    const since = Date.now() - ms
    if (since < 3_600_000) return `${Math.max(1, Math.round(since / 60_000))} min ago`
    if (since < 86_400_000) return `${Math.round(since / 3_600_000)} h ago`
    return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(ms)
  }
</script>

<div class="page">
  {#if !notify.supported}
    <!-- A phone fact, said before any box fact: on iOS the push machinery
         only exists once the app is installed, and no box can change that. -->
    <Group>
      <Row><span class="said">Add this app to your home screen first — notifications can only reach a phone from there.</span></Row>
    </Group>
  {:else if !site.heardFromBox}
    <!-- Nothing below is known yet: before the box's hello, its capabilities
         and this phone's role are guesses, and a sentence built on a guess is
         a claim about the box. -->
    <Group><Row><span class="said dim">Reaching your box…</span></Row></Group>
  {:else if !site.canConfigure}
    <Group><Row><span class="said dim">Notifications are chosen by this home's owner.</span></Row></Group>
  {:else if !site.session.caps.has(CAP_PASSTHROUGH)}
    <Group><Row><span class="said dim">Notifications need newer software on your box.</span></Row></Group>
  {:else if notify.oldBox}
    <Group><Row><span class="said dim">Your box doesn't have that yet — it may be running older software.</span></Row></Group>
  {:else if notify.enabled}
    <Group>
      <Row
        label={notify.busy === 'testing' ? 'Asking your box…' : 'Send a test'}
        disabled={notify.busy !== 'none'}
        onclick={() => void notify.sendTest()}
      />
      <Row
        label={notify.busy === 'disabling' ? 'Turning off…' : 'Turn off on this phone'}
        disabled={notify.busy !== 'none'}
        onclick={() => void notify.disable()}
      />
      {#snippet footer()}
        {#if notify.testSent}<p>Sent — it shows up on this phone in a moment.</p>{/if}
      {/snippet}
    </Group>
  {:else}
    <Group>
      <Row
        icon="bell-badge"
        label={notify.busy === 'enabling' ? 'Turning on…' : 'Allow notifications on this phone'}
        disabled={notify.busy !== 'none'}
        onclick={() => void notify.enable()}
      />
    </Group>
  {/if}

  {#if notify.error}
    <p class="problem">{notify.error}</p>
  {/if}

  {#if site.heardFromBox && canManage && !notify.oldBox && rulesKnown}
    <Group>
      <Row
        label="Notifications from your box"
        testid="notify-box"
        toggle={{ checked: boxOn, onchange: toggleBox }}
        disabled={notify.busy !== 'none' && notify.busy !== 'saving'}
      />
      {#snippet footer()}
        <p>Notices about access come even with this off.</p>
      {/snippet}
    </Group>

    {#each groups as g (g.title)}
      <Group title={g.title}>
        {#each g.kinds as kind (kind)}
          <Row
            label={KIND_LABELS[kind]}
            testid={`notify-${kind}`}
            toggle={{ checked: shown(kind), onchange: () => toggle(kind) }}
            disabled={!boxOn || (notify.busy !== 'none' && notify.busy !== 'saving')}
          />
        {/each}
        {#if g.title === 'The box and its devices' && notify.enabled}
          <!-- The relay's own, with no switch: the box cannot gate a message
               about its own absence. It follows this phone's subscription. -->
          <Row
            label={KIND_LABELS['box.unreachable']}
            toggle={{ checked: true, onchange: () => {} }}
            disabled
          />
        {/if}
      </Group>
    {/each}

    <!-- Room held for the receipt, so the page does not move when it lands.
         A write that fails puts the switches back to what the box holds. -->
    <p class="status" class:problem={failed} role="status">{writeStatus}</p>
  {/if}

  {#if notify.history.length > 0}
    <Group title="Sent">
      {#each notify.history as row (row.title + row.atMs)}
        <Row label={row.title} value={when(row.atMs)} />
      {/each}
    </Group>
  {/if}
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
    padding: 0 16px;
    font-size: 13px;
    color: var(--alarm);
  }

  .status {
    min-height: 1.4em;
    margin-top: -20px;
    padding: 0 16px;
    font-size: 13px;
    color: var(--fg-dim);
  }
</style>

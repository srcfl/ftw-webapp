<!--
  Settings › Access: where an owner can find assistant connection steps,
  see the phones this box trusts, and invite someone to view.

  A viewer's app draws none of this. Hiding a control is presentation and the
  box refuses the request behind it either way — but showing someone a button
  that will be refused is the thing this app must not do, and the roster is
  not a viewer's to see. A viewer is told plainly what they have instead.

  There is no "make this person an owner" here, deliberately. An owner is
  admitted by the code on the box, in the house; promoting someone remotely is
  a bigger power than this page should hold.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import { askWhenLive } from '$lib/state/ask.svelte'
  import { AccessStore, assistantAccessAvailable, roleLabel } from '$lib/state/access.svelte'
  import { CAP_API_PASSTHROUGH } from '$lib/protocol/contract'
  import { ROLE_OWNER } from '$lib/protocol/messages'
  import type { SiteStore } from '$lib/state/site.svelte'
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import { ASSISTANT_URL } from '$views/HelpGroup.svelte'

  interface Props {
    site: SiteStore
  }

  let { site }: Props = $props()

  const access = new AccessStore(untrack(() => site))

  // Which phone is this one. A local read, so it never waits on the box.
  void access.identify()

  const canManage = $derived(site.canConfigure && site.session.caps.has(CAP_API_PASSTHROUGH))

  // Asked when the session is up, again when it comes back, and again after
  // an ask the box could not answer. Nothing is asked at all when this phone
  // is not allowed to see the list.
  askWhenLive(
    untrack(() => site),
    () => (canManage ? 'members' : null),
    () => access.load()
  )

  /** Which phone is being confirmed for removal. Null when none. */
  let confirming = $state<string | null>(null)

  const members = $derived(access.members)
  const owners = $derived(members.filter((m) => m.role === ROLE_OWNER).length)

  function seen(ms: number | null): string {
    if (ms === null || ms <= 0) return 'not seen yet'
    const since = Date.now() - ms
    if (since < 120_000) return 'here now'
    if (since < 3_600_000) return `${Math.round(since / 60_000)} min ago`
    if (since < 86_400_000) return `${Math.round(since / 3_600_000)} h ago`
    return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(ms)
  }

  const inviteExpires = $derived.by(() => {
    const at = access.invite?.expiresAtMs
    if (!at) return null
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(at)
  })
</script>

<div class="page">
{#if assistantAccessAvailable(site)}
  <Group title="Assistants">
    <Row icon="sparkles" label="Connect your assistant" href={ASSISTANT_URL} tone="strong" />
    {#snippet footer()}
      <p>To approve or remove an assistant, open your FTW box and choose Settings → Access. In Home Assistant, open FTW from the sidebar first.</p>
      <p>Already connected? Ask about your home in the chat where you connected FTW.</p>
    {/snippet}
  </Group>
{/if}
{#if !site.heardFromBox}
  <!-- Nothing on this page is known yet, so it says nothing. Before the box's
       hello, `caps` is empty because nobody asked and `role` reads owner
       because that is what an old box means by silence. Rendered from those,
       this page told every cold start that its box was too old to share, and
       told a viewer's phone it owned the house. -->
  <Group><Row><span class="said dim">Reaching your box…</span></Row></Group>
{:else if !site.canConfigure}
  <Group>
    <Row><span class="said dim">You have view-only access. Changing anything belongs to this home's owner.</span></Row>
  </Group>
{:else if !site.session.caps.has(CAP_API_PASSTHROUGH)}
  <Group><Row><span class="said dim">Sharing needs newer software on your box.</span></Row></Group>
{:else}
  <Group title="Phones">
    {#each members as member (member.id)}
      <Row sub={`${roleLabel(member.role)} · ${seen(member.lastSeenMs)}${member.isThisPhone ? ' · this phone' : ''}`}>
        <span class="num">Phone {member.id}</span>
        {#snippet trailing()}
          <!-- The last owner cannot be removed. Refused at the box too, so
               this is the app agreeing with it rather than deciding it. This
               phone leaves from This phone, in Settings. -->
          {#if member.isThisPhone}
            <!-- nothing: Remove this phone is in Settings -->
          {:else if member.role === ROLE_OWNER && owners <= 1}
            <span class="meta">last owner</span>
          {:else if confirming === member.id}
            <span class="confirm">
              <button
                class="danger"
                disabled={access.busy === 'revoking'}
                onclick={() =>
                  void access.revoke(member.id).then((gone) => {
                    // Only on the box's own answer. Closing the confirmation
                    // over a refusal would look like it worked.
                    if (gone) confirming = null
                  })}
              >
                Remove
              </button>
              <button class="quiet" onclick={() => (confirming = null)}>Cancel</button>
            </span>
          {:else}
            <button class="quiet" onclick={() => (confirming = member.id)}>Remove</button>
          {/if}
        {/snippet}
      </Row>
    {:else}
      <!-- Three states, not two. A read that has not come back is not an
           empty house: this phone is on that list, so "nobody is paired" is
           a sentence the app can only say once the box has said it. -->
      <Row>
        <span class="said dim">
          {access.loading
            ? 'Reading your box…'
            : access.loaded
              ? 'No phones are paired with this box.'
              : 'The list has not come through yet. Still asking.'}
        </span>
      </Row>
    {/each}
  </Group>

  {#if access.invite}
    <Group title="Invitation">
      <Row>
        <!-- A square and never text. What is in it is the box's static key, a
             live pairing code and the rendezvous secret — everything it takes
             to become a phone this house trusts — so the only path it may take
             is a camera.

             Loaded when there is something to draw: the encoder is a few
             kilobytes that one page needs once. -->
        <span class="qr">
          {#await import('$lib/ui/QrCode.svelte') then module}
            {@const QrCode = module.default}
            <QrCode text={access.invite.url} label="Pairing code for this home" />
          {:catch}
            <span class="said dim">The code didn't load — open this page again to draw it.</span>
          {/await}
        </span>
      </Row>
      {#snippet footer()}
        <p>
          Let the person joining point their camera at this. It lets them see this home and nothing
          else, and it works once{#if inviteExpires}, until {inviteExpires}{/if}.
        </p>
      {/snippet}
    </Group>
  {:else}
    <Group>
      <Row
        icon="plus"
        label={access.busy === 'inviting' ? 'Asking your box' : 'Invite someone to view'}
        disabled={access.busy === 'inviting'}
        onclick={() => void access.inviteViewer()}
      />
      {#snippet footer()}
        <p>
          A viewer sees your readings and can change nothing. Making an invitation cancels any pairing
          code already showing on your box.
        </p>
      {/snippet}
    </Group>
  {/if}

  {#if access.error}
    <p class="problem">{access.error}</p>
  {/if}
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

  .meta {
    flex: none;
    font-size: 13px;
    color: var(--fg-muted);
  }

  .confirm {
    display: flex;
    flex: none;
    gap: var(--space-2);
    align-items: center;
  }

  .quiet {
    flex: none;
    min-height: 34px;
    padding: 0 var(--space-3);
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    font-size: 14px;
    color: var(--fg-dim);
  }

  .danger {
    flex: none;
    min-height: 34px;
    padding: 0 var(--space-3);
    border: 1px solid var(--alarm);
    border-radius: var(--radius-pill);
    font-size: 14px;
    font-weight: 500;
    color: var(--alarm);
  }

  .qr {
    display: grid;
    place-items: center;
    width: 100%;
    padding: var(--space-3) 0;
  }
</style>

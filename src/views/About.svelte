<!--
  Settings › About FTW: who made it, this build, the licences, and where the
  privacy policy and support live. The iPhone's About, with the web app's own
  facts: a version, the day it was built and the commit it was built from.

  The licence texts are a separate chunk, read when someone opens one.
-->
<script lang="ts" module>
  /** The iPhone's links, so both apps send people to the same pages. */
  export const PRIVACY_URL = 'https://ftw.sourceful.energy/privacy'
  const SUPPORT_URL = 'https://ftw.sourceful.energy/support'
  const ARCHIVE_URL = 'https://github.com/srcfl/ftw-webapp-source-archive'
</script>

<script lang="ts">
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'

  const builtOn = new Intl.DateTimeFormat(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(Date.parse(__APP_BUILT_AT__))

  type Texts = typeof import('$lib/ui/license-text')
  let texts = $state<Texts | null>(null)
  let textsFailed = $state(false)

  async function readTexts(event: Event) {
    if (!(event.currentTarget as HTMLDetailsElement).open || texts) return
    try {
      texts = await import('$lib/ui/license-text')
    } catch {
      textsFailed = true
    }
  }

  const DOCUMENTS = [
    { title: 'Client license', text: (t: Texts) => t.licenseText },
    { title: 'Third-party licenses', text: (t: Texts) => t.thirdParty },
    { title: 'Earlier licenses and notices', text: (t: Texts) => t.notices },
  ] as const
</script>

<div class="about">
  <div class="mark-row">
    <span class="mark" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M13.2 2.2 4.6 13.1c-.4.5 0 1.2.6 1.2h5.3l-1.3 7.2c-.1.7.8 1.1 1.2.5l8.6-10.9c.4-.5 0-1.2-.6-1.2h-5.3l1.3-7.2c.1-.7-.8-1.1-1.2-.5Z" /></svg>
    </span>
    <div class="who">
      <p class="name">FTW</p>
      <p>© 2026 Sourceful Labs AB and contributors.</p>
      <p class="dim">There is no warranty, to the extent the law allows.</p>
    </div>
  </div>

  <Group title="This version">
    <Row label="Version" value={__APP_VERSION__} mono />
    <Row label="Build date">
      {#snippet trailing()}<time class="value" datetime={__APP_BUILT_AT__}>{builtOn}</time>{/snippet}
    </Row>
    <Row label="Commit" value={__APP_BUILD__} mono />
  </Group>

  <Group title="Client license">
    <Row icon="archive" label="Earlier open-source versions" href={ARCHIVE_URL} />
    {#snippet footer()}
      <p>
        Official builds may be used under the Sourceful FTW Client License. Earlier open versions keep
        their original licenses and source history.
      </p>
    {/snippet}
  </Group>

  <Group title="Privacy and support">
    <Row icon="hand" label="Privacy policy" href={PRIVACY_URL} />
    <Row icon="question" label="Support" href={SUPPORT_URL} />
  </Group>

  <Group title="Licenses">
    {#each DOCUMENTS as doc (doc.title)}
      <details class="doc" ontoggle={readTexts}>
        <summary>{doc.title}</summary>
        {#if texts}
          <pre class="selectable">{doc.text(texts)}</pre>
        {:else if textsFailed}
          <p class="dim">
            The text didn't load. <a href="/licenses/ftw-client-1.0.txt">Read the client license</a>.
          </p>
        {/if}
      </details>
    {/each}
  </Group>
</div>

<style>
  .about {
    display: flex;
    flex-direction: column;
    gap: 28px;
    width: 100%;
  }

  .mark-row {
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 0 16px;
  }

  .mark {
    display: grid;
    place-items: center;
    flex: none;
    width: 52px;
    height: 52px;
    border-radius: 12px;
    background: var(--surface-raised);
    color: var(--fg);
  }

  .mark svg {
    width: 26px;
    height: 26px;
    fill: currentColor;
  }

  .who {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 13px;
  }

  .name {
    font-size: 22px;
    font-weight: 700;
    line-height: 1.2;
  }

  .dim {
    color: var(--fg-dim);
  }

  .value {
    color: var(--fg-dim);
    white-space: nowrap;
  }

  .doc {
    position: relative;
  }

  .doc + .doc::before {
    content: '';
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 1px;
    background: var(--line-soft);
  }

  summary {
    display: flex;
    align-items: center;
    min-height: 50px;
    padding: 10px 16px;
    font-size: 16px;
    cursor: pointer;
    list-style: none;
  }

  summary::-webkit-details-marker {
    display: none;
  }

  summary::after {
    content: '';
    margin-left: auto;
    width: 7px;
    height: 7px;
    border-right: 1.8px solid var(--fg-muted);
    border-bottom: 1.8px solid var(--fg-muted);
    transform: rotate(-45deg);
    transition: transform var(--motion-fast) var(--ease);
  }

  .doc[open] summary::after {
    transform: rotate(45deg);
  }

  pre,
  .doc p {
    padding: 0 16px 16px;
    font-size: 12px;
    color: var(--fg-dim);
  }

  pre {
    max-height: 24rem;
    overflow-y: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: var(--mono);
  }

  .doc a {
    color: inherit;
    text-decoration: underline;
  }
</style>

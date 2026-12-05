<script lang="ts">
  let texts = $state<{ licenseText: string; notices: string; thirdParty: string } | null>(null)
  let loadFailed = $state(false)
  async function loadTexts(event: Event) {
    if (!(event.currentTarget as HTMLDetailsElement).open || texts) return
    try {
      texts = await import('./license-text')
    } catch {
      loadFailed = true
    }
  }
  const revision = /^[0-9a-f]{7,40}$/.test(__APP_BUILD__) ? __APP_BUILD__ : null
  const base = 'https://github.com/srcfl/ftw-webapp'
</script>

<details class="source-notice" ontoggle={loadTexts}>
  <summary>Source &amp; licenses</summary>
  <p>© 2026 Sourceful Labs AB and contributors. AGPLv3 with the Energyplan
    combination permission. You may copy, modify and redistribute this app
    under its license. No warranty to the extent permitted by law.</p>
  <a href={revision ? `${base}/tree/${revision}` : base} target="_blank" rel="noreferrer">
    {revision ? 'Source code of this version' : 'Source code on GitHub'}
  </a>
  {#if texts}
    <details><summary>License</summary><pre>{texts.licenseText}</pre></details>
    <details><summary>Third-party licenses</summary><pre>{texts.thirdParty}</pre></details>
    <details><summary>Earlier licenses and notices</summary><pre>{texts.notices}</pre></details>
  {:else if loadFailed}
    <p>License text could not load. <a href="/licenses/LICENSE.txt">Read the license</a>.</p>
  {:else}
    <p>Loading license text…</p>
  {/if}
</details>

<style>
  .source-notice { padding: 1rem; font-size: .75rem; color: var(--fg-dim); }
  summary { cursor: pointer; }
  details details { margin-top: .75rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 24rem; overflow-y: auto; }
  a { color: inherit; text-decoration: underline; }
</style>

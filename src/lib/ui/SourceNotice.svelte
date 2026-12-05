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
</script>

<details class="source-notice" ontoggle={loadTexts}>
  <summary>Licenses</summary>
  <p>© 2026 Sourceful Labs AB. Official builds may be used under the Sourceful FTW Client License.
    Third-party code keeps its own licenses.</p>
  <a href="https://github.com/srcfl/ftw-webapp-source-archive" target="_blank" rel="noreferrer">Earlier open-source versions</a>
  {#if texts}
    <details><summary>Client license</summary><pre>{texts.licenseText}</pre></details>
    <details><summary>Third-party licenses</summary><pre>{texts.thirdParty}</pre></details>
    <details><summary>Earlier licenses and notices</summary><pre>{texts.notices}</pre></details>
  {:else if loadFailed}
    <p>License text could not load. <a href="/licenses/ftw-client-1.0.txt">Read the client license</a>.</p>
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

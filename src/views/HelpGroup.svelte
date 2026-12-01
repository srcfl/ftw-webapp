<!--
  Help, the one way to it (Fredrik, 1 Dec 2026: support is community support
  and nothing else). First the owner's own AI assistant, which can read the
  box; then the FTW community on Discord. In Settings and in About FTW, as on
  the iPhone (srcfl/ftw-app, appleApp/FTW/About/HelpSection.swift).

  The iPhone's first row opens its Access page, where assistants are let in.
  The web app has no assistants yet, so here it opens the start page's steps
  for connecting one. Discord is ftw.energy's address, which redirects to the
  current invite, so a new invite never needs a new build.
-->
<script lang="ts" module>
  export const ASSISTANT_URL = 'https://ftw.energy/start#assistant'
  export const DISCORD_URL = 'https://ftw.energy/discord'
</script>

<script lang="ts">
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
</script>

<Group title="Help">
  <Row icon="sparkles" label="Ask your AI assistant" href={ASSISTANT_URL} testid="help-assistant" />
  <Row icon="bubbles" label="Ask the community on Discord" href={DISCORD_URL} testid="help-discord" />
  {#snippet footer()}
    <p>An assistant you let in can read your box.</p>
  {/snippet}
</Group>

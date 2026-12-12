<!--
  Help opens Access for a confirmed owner whose box supports assistants.
  Pairing, demo, and other homes use the public connection guide. Discord
  follows the assistant and uses the site's redirect to the current invite.
-->
<script lang="ts" module>
  export const ASSISTANT_URL = 'https://ftw.energy/start#assistant'
  export const DISCORD_URL = 'https://ftw.energy/discord'
</script>

<script lang="ts">
  import Group from '$lib/ui/Group.svelte'
  import Row from '$lib/ui/Row.svelte'
  import { settingsHash } from '$lib/state/settings-nav.svelte'

  let { canManageAssistants = false }: { canManageAssistants?: boolean } = $props()
</script>

<Group title="Help">
  <Row
    icon="sparkles"
    label="Ask your AI assistant"
    href={canManageAssistants ? settingsHash('access') : ASSISTANT_URL}
    tone="strong"
    testid="help-assistant"
  />
  <Row icon="bubbles" label="Ask the community on Discord" href={DISCORD_URL} testid="help-discord" />
  {#snippet footer()}
    <p>Ask about your charging, plan, or devices. You choose what the assistant can see.</p>
  {/snippet}
</Group>

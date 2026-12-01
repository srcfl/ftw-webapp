import { fileURLToPath } from 'node:url'
import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

const configPath = fileURLToPath(new URL('./wrangler.jsonc', import.meta.url))

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath } })],
  test: {
    include: ['research/test/**/*.test.ts'],
  },
})

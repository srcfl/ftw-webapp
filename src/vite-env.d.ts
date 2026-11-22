/// <reference types="vite/client" />
/// <reference types="svelte" />

/** Build identifier announced to the box at handshake. Set in vite.config.ts. */
declare const __APP_BUILD__: string
/** Human-readable web app version shown in Settings › About FTW. */
declare const __APP_VERSION__: string
/** ISO timestamp for the production build shown in Settings › About FTW. */
declare const __APP_BUILT_AT__: string

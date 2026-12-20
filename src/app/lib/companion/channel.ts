import type { Channel } from './protocol'

/** This tab's channel: the Vite dev server is `dev`, a built Studio is `release` (docs/mcp-channels-plan.md). It pairs only with a
 * companion of the same channel, and on `dev` pairs on its own and lets agents work without asking. */
export const TAB_CHANNEL: Channel = import.meta.env.DEV ? 'dev' : 'release'
export const STUDIO_BUILD: string = typeof __STUDIO_BUILD__ === 'string' ? __STUDIO_BUILD__ : 'unknown'

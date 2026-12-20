import type { RootState } from '@react-three/fiber'

/** The canvas's renderer state, for capturing a frame outside React (the agent's screenshots); set by `CaptureBridge`. */
export const captureHandle: { current: (() => RootState) | null } = { current: null }

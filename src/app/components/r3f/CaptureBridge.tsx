import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import type { RootState } from '@react-three/fiber'

/** The canvas's renderer state, for capturing a frame outside React (the agent's screenshots, `lib/llm/capture.ts`). */
export const captureHandle: { current: (() => RootState) | null } = { current: null }

export function CaptureBridge() {
  const get = useThree((s) => s.get)
  useEffect(() => { captureHandle.current = get; return () => { if (captureHandle.current === get) captureHandle.current = null } }, [get])
  return null
}

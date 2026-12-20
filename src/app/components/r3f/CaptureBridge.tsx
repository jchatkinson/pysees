import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import { captureHandle } from '@/app/lib/llm/captureHandle'

export function CaptureBridge() {
  const get = useThree((s) => s.get)
  useEffect(() => { captureHandle.current = get; return () => { if (captureHandle.current === get) captureHandle.current = null } }, [get])
  return null
}

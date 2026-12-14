import { useMemo } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { resolveSceneStyle, type SceneStyle } from './sceneStyle'

/** The scene style in force: the defaults with the user's changes (`lib/sceneStyle.ts`). */
export function useSceneStyle(): SceneStyle {
  const o = useAppStore((s) => s.sceneStyle)
  return useMemo(() => resolveSceneStyle(o), [o])
}

import type { ThreeEvent } from '@react-three/fiber'

export type MenuTarget = { kind: 'element' | 'node'; id: number }

// The object under a right-click, set by its R3F handler during the canvas's contextmenu event and read (then cleared) by
// `SceneContextMenu`'s listener on the viewport as the same event bubbles up.
let pending: MenuTarget | null = null
export const takeMenuTarget = () => { const t = pending; pending = null; return t }

/** `onContextMenu` for a pickable layer: `idOf` maps the hit to an element (or node) id, or null to let the event fall through. */
export function menuHandler<E extends MouseEvent>(kind: MenuTarget['kind'], idOf: (e: ThreeEvent<E>) => number | null | undefined) {
  return (e: ThreeEvent<E>) => {
    const id = idOf(e)
    if (id == null) return
    e.stopPropagation()
    pending = { kind, id }
  }
}

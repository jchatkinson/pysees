import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import type { ElementEntity, Model } from '@/app/types/model'
import { isArea } from '@/app/lib/areas'
import { withAutoMesh } from '@/app/lib/autoMesh'
import { useSegmentLines } from './batchHooks'

/**
 * The shells the visible area objects are meshed into when the model runs (`withAutoMesh`), as thin lines over the areas, each edge
 * once. Drawing only: the areas stay the objects that are picked.
 */
export function AnalysisMeshLayer({ model, elements }: { model: Model; elements: Map<number, ElementEntity> }) {
  const segments = useMemo(() => {
    const shown = new Set([...elements.values()].filter((e) => isArea(e.eleType)).map((e) => e.id))
    const out: number[] = []
    if (!shown.size) return out
    const mesh = withAutoMesh(model).model, seen = new Set<string>()
    for (const e of mesh.elements.values()) {
      if (!shown.has(Number(e.args.meshOf)) || e.nodes.length < 3) continue
      e.nodes.forEach((a, k) => {
        const b = e.nodes[(k + 1) % e.nodes.length], key = a < b ? `${a},${b}` : `${b},${a}`
        if (seen.has(key)) return
        seen.add(key)
        const p = mesh.nodes.get(a)!.coords, q = mesh.nodes.get(b)!.coords
        out.push(p[0], p[1] ?? 0, p[2] ?? 0, q[0], q[1] ?? 0, q[2] ?? 0)
      })
    }
    return out
  }, [model, elements])
  const lines = useSegmentLines(segments.length / 6, '#64748b', 1, true)
  const seen = useRef<{ lines: object; segments: number[] } | null>(null)
  useFrame(() => {
    if (seen.current?.lines === lines.lines && seen.current.segments === segments) return
    seen.current = { lines: lines.lines, segments }
    lines.write((buf) => buf.set(segments))
  })
  return segments.length > 0 ? <primitive object={lines.lines} /> : null
}

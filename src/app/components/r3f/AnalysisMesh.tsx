import { useMemo, useRef } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useFrame } from '@react-three/fiber'
import type { ElementEntity, Model } from '@/app/types/model'
import { isArea } from '@/app/lib/areas'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { useSegmentLines } from './batchHooks'

/**
 * What the visible objects become when the model runs (`withAnalysisModel`): the shells areas are meshed into as thin lines over the
 * areas (each edge once), ticks across members where they split, and each soil spring as a short line from its node into the soil.
 * Drawing only: the objects stay what is picked.
 */
export function AnalysisMeshLayer({ model, elements }: { model: Model; elements: Map<number, ElementEntity> }) {
  const { segments, springs } = useMemo(() => {
    const shown = new Set([...elements.keys()])
    const out: number[] = [], springs: number[] = []
    if (![...elements.values()].some((e) => isArea(e.eleType) || e.args.autoMesh !== undefined || e.args.soil !== undefined)) return { segments: out, springs }
    const mesh = withAnalysisModel(model).model, seen = new Set<string>()
    const at = (id: number) => { const c = mesh.nodes.get(id)!.coords; return [c[0], c[1] ?? 0, c[2] ?? 0] }
    // A typical piece length sizes the ticks and the spring lines.
    let h = 0, count = 0
    for (const e of mesh.elements.values()) {
      if (!shown.has(Number(e.args.meshOf ?? e.id)) || e.eleType === 'zeroLength') continue
      const a = at(e.nodes[0]), b = at(e.nodes[1]); h += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); count++
    }
    const tick = count ? (0.25 * h) / count : 0
    for (const e of mesh.elements.values()) {
      const owner = Number(e.args.meshOf ?? e.args.springOf ?? e.id)
      if (!shown.has(owner)) continue
      if (e.eleType === 'zeroLength' && e.args.springOf !== undefined) {
        // From the structure's node a short way into the soil (against the spring's axis).
        const ground = mesh.fixes.has(e.nodes[0]) ? 0 : 1, p = at(e.nodes[1 - ground])
        const o = e.args.orient as number[] | undefined, d = Number((e.args.dir as number[])[0]) - 1
        const x = o ? [o[0], o[1], o[2]] : [0, 1, 2].map((k) => (k === d ? 1 : 0)), sign = ground === 0 ? -1 : 1
        springs.push(...p, ...p.map((v, k) => v + sign * x[k] * tick))
        continue
      }
      if (e.nodes.length === 2 && isMeshPieceOf(e)) {
        // A split point: a short tick at the piece's first node, across the member.
        const a = at(e.nodes[0]), b = at(e.nodes[1]), L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1
        const dir = [(b[0] - a[0]) / L, (b[1] - a[1]) / L, (b[2] - a[2]) / L]
        const across = Math.abs(dir[2]) > 0.9 ? [1, 0, 0] : [-dir[1], dir[0], 0]
        out.push(...a.map((v, k) => v - across[k] * tick * 0.4), ...a.map((v, k) => v + across[k] * tick * 0.4))
        continue
      }
      if (!isArea(model.elements.get(owner)?.eleType ?? '') || e.nodes.length < 3) continue
      e.nodes.forEach((a, k) => {
        const b = e.nodes[(k + 1) % e.nodes.length], key = a < b ? `${a},${b}` : `${b},${a}`
        if (seen.has(key)) return
        seen.add(key)
        const p = mesh.nodes.get(a)!.coords, q = mesh.nodes.get(b)!.coords
        out.push(p[0], p[1] ?? 0, p[2] ?? 0, q[0], q[1] ?? 0, q[2] ?? 0)
      })
    }
    return { segments: out, springs }
  }, [model, elements])
  const { colors } = useSceneStyle()
  const lines = useSegmentLines(segments.length / 6, colors.analysisMesh, 1, true)
  const soil = useSegmentLines(springs.length / 6, colors.soilSpring, 1.5)
  const seen = useRef<{ lines: object; soil: object; segments: number[] } | null>(null)
  useFrame(() => {
    if (seen.current?.lines === lines.lines && seen.current.soil === soil.lines && seen.current.segments === segments) return
    seen.current = { lines: lines.lines, soil: soil.lines, segments }
    lines.write((buf) => buf.set(segments))
    soil.write((buf) => buf.set(springs))
  })
  return <>{segments.length > 0 && <primitive object={lines.lines} />}{springs.length > 0 && <primitive object={soil.lines} />}</>
}

const isMeshPieceOf = (e: ElementEntity) => typeof e.args.meshOf === 'number'

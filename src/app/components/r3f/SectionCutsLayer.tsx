import { useEffect, useMemo } from 'react'
import { useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import type { NodeEntity } from '@/app/types/model'
import type { SectionCut } from '@/app/lib/sectionCuts'
import { planElevation, type ViewMode } from '@/app/lib/editor/viewSlice'
import { useSegmentLines } from './batchHooks'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'

type V3 = [number, number, number]
const COLOR = '#c026d3'
const LABEL_STYLE: SceneLabelStyle = { size: 10, weight: 600, color: COLOR, halo: '#ffffff', anchor: 'top-left', offset: [4, 2], lift: 32 }

/** Each cut as outlines (closed loops of points) and fill quads, clipped to the model's box padded by 5% (2D: a line across the model). */
function cutOutlines(cuts: SectionCut[], nodes: Map<number, NodeEntity>, ndm: 2 | 3, planZ: number | null): { name: string; loops: V3[][]; quads: V3[][] }[] {
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity]
  for (const n of nodes.values()) for (let k = 0; k < 3; k++) { const v = n.coords[k] ?? 0; lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v) }
  if (!(lo[0] <= hi[0])) return []
  const pad = 0.05 * Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2], 1)
  const [x0, y0, z0] = lo.map((v) => v - pad), [x1, y1, z1] = hi.map((v) => v + pad)
  const tol = 1e-6 * Math.max(1, ...hi.map(Math.abs), ...lo.map(Math.abs))
  return cuts.map((c) => {
    const at = c.at ?? 0
    const rect = (q: V3[]) => ({ name: c.name, loops: [q], quads: [q] })
    if (ndm === 2) {
      if (c.kind === 'level') return { name: c.name, loops: [[[x0, at, 0], [x1, at, 0]]], quads: [] }
      if (c.kind === 'x') return { name: c.name, loops: [[[at, y0, 0], [at, y1, 0]]], quads: [] }
      return { name: c.name, loops: [], quads: [] }
    }
    if (c.kind === 'level') return planZ !== null && Math.abs(planZ - at) > tol ? { name: c.name, loops: [], quads: [] } : rect([[x0, y0, at], [x1, y0, at], [x1, y1, at], [x0, y1, at]])
    if (c.kind === 'x') return rect([[at, y0, z0], [at, y1, z0], [at, y1, z1], [at, y0, z1]])
    if (c.kind === 'y') return rect([[x0, at, z0], [x1, at, z0], [x1, at, z1], [x0, at, z1]])
    const pts = c.line ?? [], quads: V3[][] = []
    for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]]; quads.push([[a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1]]) }
    return { name: c.name, loops: quads, quads }
  })
}

/** Section cuts drawn in the scene: each plane's outline (batched lines), a faint fill and its name. */
export function SectionCutsLayer({ nodes, ndm, mode }: { nodes: Map<number, NodeEntity>; ndm: 2 | 3; mode: ViewMode }) {
  const cuts = useAppStore((s) => s.sectionCuts)
  const levels = useAppStore((s) => s.levels)
  const invalidate = useThree((s) => s.invalidate)
  const planZ = ndm === 3 && mode.kind === 'plan' ? planElevation(levels, mode.level) : null
  const shapes = useMemo(() => cutOutlines(cuts, nodes, ndm, planZ), [cuts, nodes, ndm, planZ])
  const segments = useMemo(() => {
    const out: [V3, V3][] = []
    for (const s of shapes) for (const loop of s.loops) {
      if (loop.length === 2) { out.push([loop[0], loop[1]]); continue }
      loop.forEach((p, i) => out.push([p, loop[(i + 1) % loop.length]]))
    }
    return out
  }, [shapes])
  const { lines, write } = useSegmentLines(segments.length, COLOR, 1.5)
  useEffect(() => { write((buf) => segments.forEach(([a, b], i) => { buf.set(a, i * 6); buf.set(b, i * 6 + 3) })); invalidate() }, [segments, write, invalidate])
  const fill = useMemo(() => {
    const quads = shapes.flatMap((s) => s.quads)
    if (!quads.length) return null
    const pos = new Float32Array(quads.length * 18)
    quads.forEach((q, i) => [q[0], q[1], q[2], q[0], q[2], q[3]].forEach((p, k) => pos.set(p, i * 18 + k * 3)))
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    const m = new Mesh(g, new MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.06, depthWrite: false, side: DoubleSide }))
    m.raycast = () => {}
    return m
  }, [shapes])
  useEffect(() => () => { if (fill) { fill.geometry.dispose(); (fill.material as MeshBasicMaterial).dispose() } }, [fill])
  const labels = useMemo(() => shapes.flatMap((s) => {
    const loop = s.loops[0]
    if (!loop) return []
    // The top corner of the first outline (a 2D line: its first end).
    const p = loop.length === 4 ? loop[3] : loop[0]
    return [{ position: p, text: s.name }]
  }), [shapes])
  if (!segments.length) return null
  return (
    <>
      <primitive object={lines} />
      {fill && <primitive object={fill} />}
      <SceneLabels labels={labels} style={LABEL_STYLE} />
    </>
  )
}

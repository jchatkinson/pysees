import { useEffect, useMemo } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useThree } from '@react-three/fiber'
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicMaterial } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import type { NodeEntity } from '@/app/types/model'
import type { SectionCut } from '@/app/lib/sectionCuts'
import { planElevation, type ViewMode } from '@/app/lib/editor/viewSlice'
import { useSegmentLines } from './batchHooks'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'

type V3 = [number, number, number]
const LABEL_BASE: Omit<SceneLabelStyle, 'color'> = { size: 10, weight: 600, halo: '#ffffff', anchor: 'top-left', offset: [4, 2], lift: 32 }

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
    if (c.kind === 'line') {
      // Each segment swept along `toward` across the model's box (or the cut's depth); in 2D the drawn line itself.
      const pts = (c.line ?? []).map((p): V3 => [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]), t = (c.toward ?? [0, 0, 1]) as V3
      const tn = Math.hypot(...t) || 1, u: V3 = [t[0] / tn, t[1] / tn, t[2] / tn], o = pts[0] ?? [0, 0, 0]
      const along = (p: V3) => (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1] + (p[2] - o[2]) * u[2]
      if (ndm === 2) return { name: c.name, loops: pts.slice(1).map((b, i) => [pts[i], b]), quads: [] }
      const box = [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z): V3 => [x, y, z]))).map(along)
      const [d0, d1] = c.depth ?? [Math.min(...box), Math.max(...box)]
      const sweep = (p: V3, d: number): V3 => { const k = d - along(p); return [p[0] + u[0] * k, p[1] + u[1] * k, p[2] + u[2] * k] }
      const quads: V3[][] = []
      for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]]; quads.push([sweep(a, d0), sweep(b, d0), sweep(b, d1), sweep(a, d1)]) }
      return { name: c.name, loops: quads, quads }
    }
    if (ndm === 2) {
      if (c.kind === 'level') return { name: c.name, loops: [[[x0, at, 0], [x1, at, 0]]], quads: [] }
      if (c.kind === 'x') return { name: c.name, loops: [[[at, y0, 0], [at, y1, 0]]], quads: [] }
      return { name: c.name, loops: [], quads: [] }
    }
    if (c.kind === 'level') return planZ !== null && Math.abs(planZ - at) > tol ? { name: c.name, loops: [], quads: [] } : rect([[x0, y0, at], [x1, y0, at], [x1, y1, at], [x0, y1, at]])
    if (c.kind === 'x') return rect([[at, y0, z0], [at, y1, z0], [at, y1, z1], [at, y0, z1]])
    return rect([[x0, at, z0], [x1, at, z0], [x1, at, z1], [x0, at, z1]])
  })
}

/** Section cuts drawn in the scene: each plane's outline (batched lines), a faint fill and its name. */
export function SectionCutsLayer({ nodes, ndm, mode }: { nodes: Map<number, NodeEntity>; ndm: 2 | 3; mode: ViewMode }) {
  const shown = useAppStore((s) => s.viewSettings.showSectionCuts || s.activeTool === 'sectionCut')
  const all = useAppStore((s) => s.sectionCuts)
  const cuts = useMemo(() => (shown ? all : []), [shown, all])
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
  const style = useSceneStyle(), COLOR = style.colors.sectionCut, planeOpacity = style.opacities.sectionCutPlane
  const LABEL_STYLE = useMemo((): SceneLabelStyle => ({ ...LABEL_BASE, color: COLOR }), [COLOR])
  const { lines, write } = useSegmentLines(segments.length, COLOR, 1.5)
  useEffect(() => { write((buf) => segments.forEach(([a, b], i) => { buf.set(a, i * 6); buf.set(b, i * 6 + 3) })); invalidate() }, [segments, write, invalidate])
  const fill = useMemo(() => {
    const quads = shapes.flatMap((s) => s.quads)
    if (!quads.length) return null
    const pos = new Float32Array(quads.length * 18)
    quads.forEach((q, i) => [q[0], q[1], q[2], q[0], q[2], q[3]].forEach((p, k) => pos.set(p, i * 18 + k * 3)))
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    const m = new Mesh(g, new MeshBasicMaterial({ color: COLOR, transparent: true, opacity: planeOpacity, depthWrite: false, side: DoubleSide }))
    m.raycast = () => {}
    return m
  }, [shapes, COLOR, planeOpacity])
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

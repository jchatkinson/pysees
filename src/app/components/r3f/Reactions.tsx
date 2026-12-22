import { useEffect, useMemo, useState } from 'react'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { Line } from '@react-three/drei'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { useUnits } from '@/app/lib/units/useUnits'
import type { FixEntity } from '@/app/types/model'
import type { SceneIndex } from './sceneIndex'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { PIER_FORCES, PIER_VALUES, pierSupports } from '@/app/lib/wallPiers'
import { ScreenSize } from './ScreenSize'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'

/** Arrow length and head size, in screen pixels. */
const LEN = 42
const HEAD = 8
const FORCES = ['Fx', 'Fy', 'Fz'] as const
const MOMENTS = ['Mx', 'My', 'Mz'] as const

const LABEL_STYLE: SceneLabelStyle = { size: 10, color: '#166534', offset: [6, 6], box: { fill: 'rgba(255,255,255,0.9)', stroke: '#86efac', padX: 3, height: 14, radius: 2 }, lift: 32 }

interface Reaction { nodeId: number | string; /** A wall's label lines, in place of the global components. */ wall?: { name: string; values: ArrayLike<number> }; position: [number, number, number]; forces: [number, number, number]; moments: [number, number, number] }

/** One force arrow per non-zero global component, pointing the way the support pushes on the structure, ending at the node. */
function ReactionGlyph({ r, tol }: { r: Reaction; tol: number }) {
  const COLOR = useSceneStyle().colors.reaction
  const sym = useAppStore((s) => s.sceneStyle.symbolScale ?? 1)
  return (
    <ScreenSize position={r.position} px={sym}>
      {r.forces.map((f, k) => {
        if (Math.abs(f) < tol) return null
        const d = [0, 0, 0]; d[k] = Math.sign(f)
        const tail: [number, number, number] = [-d[0] * LEN, -d[1] * LEN, -d[2] * LEN]
        // A head of two short strokes, splayed in a plane containing the arrow.
        const side = k === 2 ? [1, 0, 0] : [0, 0, 1]
        const h1: [number, number, number] = [0, 1, 2].map((i) => -d[i] * HEAD + side[i] * HEAD * 0.5) as [number, number, number]
        const h2: [number, number, number] = [0, 1, 2].map((i) => -d[i] * HEAD - side[i] * HEAD * 0.5) as [number, number, number]
        return <Line key={k} points={[tail, [0, 0, 0], h1, [0, 0, 0], h2]} segments={false} color={COLOR} lineWidth={2} />
      })}
    </ScreenSize>
  )
}

/** Support reactions at the current step, read from the run's `reaction` columns for the fixed nodes in the scene; those of a wall as one
 * resultant at its base (`wallPiers`) when `wallReactions` is on. */
export function ReactionsLayer({ index, fixes }: { index: SceneIndex; fixes: FixEntity[] }) {
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const tol = useAppStore((s) => s.zeroTolerance)
  const units = useUnits()
  const f = useResultFormat()
  const source = useResultsSource(runId)
  const query = useResultFrame()
  const [nodal, setReactions] = useState<Reaction[]>([])
  const byWall = useAppStore((s) => s.resultsView.wallReactions)
  const analysis = useResultsModel()
  const { piers, values } = useWallPiers(byWall)
  const supports = useMemo(() => pierSupports(piers, analysis), [piers, analysis])
  const reactions = useMemo(() => {
    if (!piers.length) return nodal
    const merged = new Set<number | string>(supports.flatMap((s) => s ?? []))
    const walls = piers.flatMap((p, n): Reaction[] => {
      // Drawn when the view shows its base; the support pushes on the wall against what the wall applies to it.
      if (!supports[n] || !values || !p.bottom.corners.every((c) => index.nodeIndex.has(c.node))) return []
      const v = values.subarray(PIER_VALUES * n, PIER_VALUES * n + 6)
      const force = [0, 1, 2].map((k) => -(p.axes[0][k] * v[0] + p.axes[1][k] * v[1] + p.axes[2][k] * v[2])) as [number, number, number]
      return [{ nodeId: p.key, position: p.bottom.point, forces: force, moments: [0, 0, 0], wall: { name: p.name, values: v } }]
    })
    return [...nodal.filter((r) => !merged.has(r.nodeId)), ...walls]
  }, [nodal, piers, supports, values, index])

  useEffect(() => {
    if (!source) return
    let live = true
    query.frame(source, step).then((frame) => {
      if (!live) return
      if (!frame) { setReactions([]); return }
      const out: Reaction[] = []
      for (const fix of fixes) {
        const row = index.nodeIndex.get(fix.nodeId)
        const entry = source.layout.columns.reaction.get(fix.nodeId)
        if (row === undefined || !entry) continue
        const read = (names: readonly string[]) => names.map((n) => { const c = entry.labels.indexOf(n); return c < 0 ? 0 : frame.row[entry.offset + c] }) as [number, number, number]
        out.push({ nodeId: fix.nodeId, position: [index.nodeCoords[row * 3], index.nodeCoords[row * 3 + 1], index.nodeCoords[row * 3 + 2]], forces: read(FORCES), moments: read(MOMENTS) })
      }
      setReactions(out)
    }).catch(() => { if (live) setReactions([]) })
    return () => { live = false }
  }, [source, step, query, fixes, index])

  // One label per reaction, all in one layer: a row per non-zero component.
  const labels = useMemo(() => {
    const fmt = (cat: 'force' | 'moment', v: number) => `${f.label(units.toDisplay(cat, v), tol)}${units.active ? ` ${units.symbol(cat)}` : ''}`
    return reactions.flatMap((r) => {
      if (r.wall) { const { name, values: v } = r.wall; return [{ position: r.position, text: [name, ...PIER_FORCES.map((n, k) => `${n} ${fmt(k < 3 ? 'force' : 'moment', v[k])}`)].join('\n') }] }
      const lines = [...FORCES.map((n, k) => [n, r.forces[k], 'force'] as const), ...MOMENTS.map((n, k) => [n, r.moments[k], 'moment'] as const)]
        .filter(([, v]) => Math.abs(v) >= tol).map(([n, v, cat]) => `${n} ${fmt(cat, v)}`)
      return lines.length ? [{ position: r.position, text: lines.join('\n') }] : []
    })
  }, [reactions, tol, units, f])
  if (!source) return null
  return (
    <>
      {reactions.map((r) => <ReactionGlyph key={r.nodeId} r={r} tol={tol} />)}
      <SceneLabels labels={labels} style={LABEL_STYLE} />
    </>
  )
}

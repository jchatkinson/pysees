import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Vector3 } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import type { ElementEntity, Model } from '@/app/types/model'
import { rebuildStudWall, studWallArgs, studWallFrame, studWallLayoutProblems } from '@/app/lib/studWalls'
import { dragOpening, openingBoxes, openingGaps, setOpening, type OpeningBox, type OpeningGrip } from '@/app/lib/studWallOpenings'
import { guessFraming, lumberScale } from '@/app/lib/lumber'
import { fmt } from '@/app/lib/studWallForm'
import { useUnits } from '@/app/lib/units/useUnits'
import type { UnitContext } from '@/app/lib/units/units'
import { useSegmentLines } from './batchHooks'
import { SceneLabels, type SceneLabel, type SceneLabelStyle } from './SceneLabels'
import { ScreenSize } from './ScreenSize'

const GRIP_PX = 8
const OUTLINE = '#2563eb', ACTIVE = '#ea580c'
const DIM_STYLE: SceneLabelStyle = { size: 10, weight: 600, color: '#9a3412', anchor: 'center', box: { fill: 'rgba(255,255,255,0.92)', stroke: '#fdba74', padX: 4, height: 15, radius: 2 }, lift: 40 }
/** A rounding step for dragged edges, in display units: 10 mm, 1 cm, 1 cm in m, ½ in, ½ in in ft; a unitless model rounds to ~1/200 of the wall. */
const STEPS: Record<string, number> = { mm: 10, cm: 1, m: 0.01, in: 0.5, ft: 1 / 24 }

type V3 = [number, number, number]
interface Drag { i: number; grip: OpeningGrip; x: number; y: number; box0: OpeningBox; box: OpeningBox }

/** The opening grips of the one selected stud wall, in select mode outside results; see `WallOpenings`. */
export function OpeningGrips() {
  const tool = useAppStore((s) => s.activeTool)
  const selected = useAppStore((s) => s.selectedElementIds)
  const results = useAppStore((s) => s.resultsView.type !== 'none' && s.resultsView.runId !== null)
  const model = useAppStore((s) => s.model)
  const el = selected.length === 1 ? model.elements.get(selected[0]) : undefined
  if (!el || el.eleType !== 'studWall' || tool !== 'select' || results || !studWallArgs(el.args).layout?.openings?.length) return null
  return <WallOpenings key={el.id} element={el} model={model} />
}

/**
 * A selected stud wall's openings, editable in the scene: drag an opening to move it (a door only along the wall), or an edge grip to resize
 * it (left, right, head, and a window's sill). While moving, the clear distances to the wall ends or neighbouring openings and to the base
 * and framing top show; while resizing, the width and height. Edges round to a display step and snap to studs within a few pixels; Alt
 * turns both off, Esc cancels. Releasing writes the layout as one undo step (`setOpening`, `rebuildStudWall`).
 */
function WallOpenings({ element, model }: { element: ElementEntity; model: Model }) {
  const { camera, gl, invalidate } = useThree()
  const u = useUnits()
  const editModel = useAppStore((s) => s.editModel)
  const a = studWallArgs(element.args), l = a.layout
  const frame = studWallFrame(model, element)
  const boxes = useMemo(() => openingBoxes(l, a.framing), [l, a.framing])
  const [drag, setDrag] = useState<Drag | null>(null)
  const [hover, setHover] = useState<{ i: number; grip: OpeningGrip } | null>(null)
  const live = useRef({ drag, boxes })
  useLayoutEffect(() => { live.current = { drag, boxes } })

  const world = (x: number, y: number): V3 => (frame ? [0, 1, 2].map((k) => frame.o[k] + frame.ex[k] * x + frame.ey[k] * y) as V3 : [0, 0, 0])
  const shown = (i: number) => (drag?.i === i ? drag.box : boxes[i])
  const grips = (b: OpeningBox): [OpeningGrip, number, number][] => {
    const xm = (b.x0 + b.x1) / 2, ym = (b.sill + b.head) / 2
    return [['left', b.x0, ym], ['right', b.x1, ym], ['top', xm, b.head], ...(b.door ? [] : [['bottom', xm, b.sill] as [OpeningGrip, number, number]])]
  }

  useEffect(() => {
    if (!frame) return
    const el = gl.domElement
    const screen = (p: V3) => {
      const r = el.getBoundingClientRect(), v = new Vector3(...p).project(camera)
      return { x: (v.x + 1) * 0.5 * r.width + r.left, y: (1 - v.y) * 0.5 * r.height + r.top }
    }
    // Pixels per model length along the wall (sx) and up it (sy), at a point.
    const axes = (x: number, y: number) => {
      const s = 0.01 * Math.max(frame.L, l.height), p = screen(world(x, y)), px = screen(world(x + s, y)), py = screen(world(x, y + s))
      return { sx: [(px.x - p.x) / s, (px.y - p.y) / s], sy: [(py.x - p.x) / s, (py.y - p.y) / s] }
    }
    const len = (v: number[]) => Math.hypot(v[0], v[1])
    const visible = (b: OpeningBox, grip: OpeningGrip) => { const { sx, sy } = axes((b.x0 + b.x1) / 2, (b.sill + b.head) / 2); return grip === 'left' || grip === 'right' ? len(sx) * frame.L > 20 : len(sy) * l.height > 20 }
    const hit = (e: PointerEvent): { i: number; grip: OpeningGrip } | null => {
      const bs = live.current.boxes
      let best: { i: number; grip: OpeningGrip; d: number } | null = null
      bs.forEach((b, i) => grips(b).forEach(([grip, x, y]) => {
        if (!visible(b, grip)) return
        const p = screen(world(x, y)), d = Math.hypot(p.x - e.clientX, p.y - e.clientY)
        if (d <= GRIP_PX && (!best || d < best.d)) best = { i, grip, d }
      }))
      if (best) return best
      // Inside an opening's outline on screen (or near it when the wall is seen edge-on) moves it.
      for (let i = 0; i < bs.length; i++) {
        const b = bs[i], q = [world(b.x0, b.sill), world(b.x1, b.sill), world(b.x1, b.head), world(b.x0, b.head)].map(screen)
        const cross = q.map((p, k) => { const n = q[(k + 1) % 4]; return (n.x - p.x) * (e.clientY - p.y) - (n.y - p.y) * (e.clientX - p.x) })
        const area = Math.abs((q[2].x - q[0].x) * (q[3].y - q[1].y) - (q[2].y - q[0].y) * (q[3].x - q[1].x)) / 2
        if (area > 30 && (cross.every((c) => c >= 0) || cross.every((c) => c <= 0))) return { i, grip: 'move' }
        if (area <= 30 && q.some((p, k) => { const n = q[(k + 1) % 4], dx = n.x - p.x, dy = n.y - p.y, t = Math.max(0, Math.min(1, ((e.clientX - p.x) * dx + (e.clientY - p.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x + t * dx - e.clientX, p.y + t * dy - e.clientY) <= 6 })) return { i, grip: 'move' }
      }
      return null
    }
    // Wall-local (dx, dy) from a screen move: least squares on the wall's two screen axes; one axis when the other is seen end-on.
    const local = (d: Drag, e: PointerEvent, from: { x: number; y: number }) => {
      const { sx, sy } = axes((d.box0.x0 + d.box0.x1) / 2, (d.box0.sill + d.box0.head) / 2)
      const m = [e.clientX - from.x, e.clientY - from.y], det = sx[0] * sy[1] - sx[1] * sy[0]
      if (Math.abs(det) > 0.2 * len(sx) * len(sy) && len(sx) > 0 && len(sy) > 0) return [(m[0] * sy[1] - m[1] * sy[0]) / det, (sx[0] * m[1] - sx[1] * m[0]) / det]
      const along = (s: number[]) => (len(s) ? (m[0] * s[0] + m[1] * s[1]) / len(s) ** 2 : 0)
      return len(sx) >= len(sy) ? [along(sx), 0] : [0, along(sy)]
    }
    const step = u.active ? u.fromDisplay('length', STEPS[u.symbol('length')] ?? 1) : 10 ** (Math.floor(Math.log10(Math.max(frame.L, 1))) - 2)
    let start: { x: number; y: number } | null = null, alt = false, suppress = false
    const snap = (v: number, axis: 'x' | 'y') => {
      if (alt) return v
      if (axis === 'x') {
        const { sx } = axes(v, 0), near = 6 / Math.max(len(sx), 1e-12)
        const stud = l.studs.map((s) => s.x).reduce((b, x) => (Math.abs(x - v) < Math.abs(b - v) ? x : b), Infinity)
        if (Math.abs(stud - v) <= near) return stud
      }
      return Math.round(v / step) * step
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== el) return
      const h = hit(e)
      if (!h) return
      e.stopPropagation(); e.preventDefault()
      const box = live.current.boxes[h.i]
      start = { x: e.clientX, y: e.clientY }; alt = e.altKey
      setDrag({ ...h, x: e.clientX, y: e.clientY, box0: box, box })
    }
    const move = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d || !start) {
        if (e.target !== el) return
        const h = hit(e)
        el.style.cursor = !h ? '' : h.grip === 'move' ? 'move' : h.grip === 'left' || h.grip === 'right' ? 'ew-resize' : 'ns-resize'
        setHover((p) => (p?.i === h?.i && p?.grip === h?.grip ? p : h))
        return
      }
      e.stopPropagation()
      alt = e.altKey
      const [dx, dy] = local(d, e, start)
      setDrag({ ...d, box: dragOpening(l, live.current.boxes, d.i, d.box0, d.grip, dx, dy, snap) })
      invalidate()
    }
    const up = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d) return
      e.stopPropagation(); suppress = true; start = null
      setDrag(null)
      const b = d.box, b0 = d.box0
      if (b.x0 === b0.x0 && b.x1 === b0.x1 && b.head === b0.head && b.sill === b0.sill) return
      const scale = lumberScale(model.config?.units, l.height)
      const f = a.framing ?? guessFraming(l, scale, !model.config?.units || !['in', 'ft'].includes(model.config.units.length))
      const next = setOpening(l, f, d.i, b, scale)
      if (studWallLayoutProblems(next.layout, frame.L).length) return
      editModel((m) => rebuildStudWall(m, element.id, next.layout, next.framing).model)
    }
    const click = (e: MouseEvent) => { if (suppress) { suppress = false; e.stopPropagation(); e.preventDefault() } }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && live.current.drag) { e.stopPropagation(); start = null; setDrag(null); invalidate() } }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('click', click, true)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('click', click, true)
      window.removeEventListener('keydown', key, true)
      el.style.cursor = ''
    }
  // The handlers read the drag and boxes through `live`; they only need rebinding when the wall or the view changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame?.L, l, a.framing, camera, gl, u, model.config?.units, element.id])

  // Outlines (every opening, the dragged one in orange) and the drag's dimension lines.
  const H = l.height, off = 0.04 * Math.max(H, frame?.L ?? H)
  const dims = drag ? dimensions(l, boxes, drag, off, u) : { segs: [] as number[][], labels: [] as { x: number; y: number; text: string }[] }
  const rect = (b: OpeningBox) => [[b.x0, b.sill, b.x1, b.sill], [b.x1, b.sill, b.x1, b.head], [b.x1, b.head, b.x0, b.head], [b.x0, b.head, b.x0, b.sill]]
  const outlines = boxes.flatMap((b, i) => (drag?.i === i ? [] : rect(b)))
  const active = drag ? [...rect(drag.box), ...dims.segs] : []
  const blue = useSegmentLines(Math.max(outlines.length, 1), OUTLINE, 2)
  const orange = useSegmentLines(Math.max(active.length, 1), ACTIVE, 1.5)
  useEffect(() => {
    const put = (segs: number[][]) => (buf: Float32Array) => { buf.fill(0); segs.forEach(([x0, y0, x1, y1], k) => { buf.set(world(x0, y0), k * 6); buf.set(world(x1, y1), k * 6 + 3) }) }
    blue.write(put(outlines)); orange.write(put(active)); invalidate()
  })
  // Rebuilt each render; there are none (and nothing is built) except while dragging, when every move changes them anyway.
  const labels: SceneLabel[] = dims.labels.map((d) => ({ position: world(d.x, d.y), text: d.text }))
  if (!frame) return null
  return (
    <>
      <primitive object={blue.lines} />
      {drag && <primitive object={orange.lines} />}
      <SceneLabels labels={labels} style={DIM_STYLE} />
      {boxes.map((_, i) => grips(shown(i)).map(([grip, x, y]) => {
        const on = (drag?.i === i && drag.grip === grip) || (!drag && hover?.i === i && hover.grip === grip)
        return (
          <ScreenSize key={`${i}${grip}`} position={world(x, y)}>
            <mesh raycast={() => null} renderOrder={10}><boxGeometry args={[on ? 9 : 7, on ? 9 : 7, on ? 9 : 7]} /><meshBasicMaterial color={on ? ACTIVE : OUTLINE} depthTest={false} /></mesh>
          </ScreenSize>
        )
      }))}
    </>
  )
}

/** The drag's dimension lines (wall-local segments, with end ticks) and labels: width and height while resizing, clear distances while moving. */
function dimensions(l: Parameters<typeof openingGaps>[0], boxes: OpeningBox[], d: Drag, off: number, u: UnitContext) {
  const segs: number[][] = [], labels: { x: number; y: number; text: string }[] = []
  const text = (v: number) => `${fmt(u.toDisplay('length', v))}${u.symbol('length') ? ` ${u.symbol('length')}` : ''}`
  const t = off / 3
  const horiz = (x0: number, x1: number, y: number, prefix = '') => { if (x1 - x0 <= 0) return; segs.push([x0, y, x1, y], [x0, y - t, x0, y + t], [x1, y - t, x1, y + t]); labels.push({ x: (x0 + x1) / 2, y, text: prefix + text(x1 - x0) }) }
  const vert = (y0: number, y1: number, x: number, prefix = '') => { if (y1 - y0 <= 0) return; segs.push([x, y0, x, y1], [x - t, y0, x + t, y0], [x - t, y1, x + t, y1]); labels.push({ x, y: (y0 + y1) / 2, text: prefix + text(y1 - y0) }) }
  const b = d.box, xm = (b.x0 + b.x1) / 2, ym = (b.sill + b.head) / 2
  if (d.grip === 'move') {
    const g = openingGaps(l, boxes, d.i, b)
    horiz(g.left[0], g.left[1], ym); horiz(g.right[0], g.right[1], ym)
    if (g.below) vert(g.below[0], g.below[1], xm)
    vert(g.above[0], g.above[1], xm)
  } else {
    horiz(b.x0, b.x1, b.head + off, 'w ')
    vert(b.sill, b.head, b.x1 + off, 'h ')
  }
  return { segs, labels }
}

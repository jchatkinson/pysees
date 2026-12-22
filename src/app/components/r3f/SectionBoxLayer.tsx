import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Raycaster, Vector2, Vector3 } from 'three'
import { useAppStore } from '@/app/store/useAppStore'
import { boxActive, boxBounds, dragBox, type Bounds, type SectionBox } from '@/app/lib/editor/viewFilter'
import { fmt } from '@/app/lib/studWallForm'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useUnits } from '@/app/lib/units/useUnits'
import { useSegmentLines } from './batchHooks'
import { SceneLabels, type SceneLabelStyle } from './SceneLabels'
import { ScreenSize } from './ScreenSize'
import { useResultHover } from './resultHover'

const HIT_PX = 14
const ACTIVE = '#ea580c'
const LABEL_STYLE: SceneLabelStyle = { size: 10, weight: 600, color: '#9a3412', offset: [14, -22], box: { fill: 'rgba(255,255,255,0.92)', stroke: '#fdba74', padX: 4, height: 15, radius: 2 }, lift: 40 }
const AXES = ['X', 'Y', 'Z']
/** A cone points along +Y: turned to each axis. */
const TURN: [number, number, number][] = [[0, 0, -Math.PI / 2], [0, 0, 0], [Math.PI / 2, 0, 0]]

type Side = 'min' | 'max'
interface Face { axis: number; side: Side }
interface Drag extends Face { start: Bounds; now: Bounds; from: number }
const same = (a: Face | null, b: Face | null) => a?.axis === b?.axis && a?.side === b?.side

/**
 * The view filter's section box in the scene, with an arrow on each face: drag one to move that face, with Shift to move the face opposite along (the
 * box slides). The view follows as it is dragged (on release in a very large model); Esc puts it back. `back` is the direction toward the camera
 * in a plan or elevation, whose axis has no arrows.
 */
export function SectionBoxLayer({ extent, ndm, back }: { extent: Bounds | null; ndm: 2 | 3; back: Vector3 | null }) {
  const box = useAppStore((s) => s.viewFilter.box)
  const on = useAppStore((s) => s.sectionBoxHandles)
  if (!on || !extent || !box || !boxActive(box)) return null
  return <BoxHandles box={box} extent={extent} ndm={ndm} back={back} />
}

const centre = (b: Bounds, f: Face): [number, number, number] => [0, 1, 2].map((k) => (k === f.axis ? b[f.side][k] : (b.min[k] + b.max[k]) / 2)) as [number, number, number]

function BoxHandles({ box, extent, ndm, back }: { box: SectionBox; extent: Bounds; ndm: 2 | 3; back: Vector3 | null }) {
  const { camera, gl, invalidate } = useThree()
  const units = useUnits()
  const color = useSceneStyle().colors.selection
  const active = useAppStore((s) => s.activeTool === 'select' && !s.flyMode && s.nodePickMode === 'none')
  const [drag, setDrag] = useState<Drag | null>(null)
  const [hover, setHover] = useState<Face | null>(null)
  const shown = drag?.now ?? boxBounds(box, extent, ndm)
  const faces: Face[] = [0, 1, 2].filter((k) => k < ndm && !(back && Math.abs(back.getComponent(k)) > 0.9)).flatMap((axis) => [{ axis, side: 'min' as Side }, { axis, side: 'max' as Side }])
  const live = useRef({ drag, shown, faces, box })
  useLayoutEffect(() => { live.current = { drag, shown, faces, box } })

  useEffect(() => {
    if (!active) return
    const el = gl.domElement, ray = new Raycaster()
    const ndc = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2) }
    const hit = (e: PointerEvent): Face | null => {
      const r = el.getBoundingClientRect(), p = ndc(e)
      let best: Face | null = null, near = HIT_PX
      for (const f of live.current.faces) {
        const c = new Vector3(...centre(live.current.shown, f)).project(camera)
        const d = c.z > 1 ? Infinity : Math.hypot(((c.x - p.x) * r.width) / 2, ((c.y - p.y) * r.height) / 2)
        if (d < near) { near = d; best = f }
      }
      return best
    }
    /** Where along the face's axis, through its centre at the drag's start, the pointer's ray passes closest: null when looking straight down it. */
    const along = (e: PointerEvent, at: [number, number, number], axis: number): number | null => {
      ray.setFromCamera(ndc(e), camera)
      const d = ray.ray.direction, w = ray.ray.origin.clone().sub(new Vector3(...at)), b = d.getComponent(axis), den = 1 - b * b
      return den < 1e-4 ? null : (w.getComponent(axis) - b * d.dot(w)) / den
    }
    const setBox = (b: SectionBox) => useAppStore.getState().setViewFilter((f) => ({ ...f, box: b }))
    let start: SectionBox | null = null, suppress = false, wrote = 0
    // The scene is rebuilt for each new box: at most this often, and only on release past 20 000 elements.
    const elements = useAppStore.getState().model.elements.size, every = elements > 20000 ? Infinity : elements > 4000 ? 200 : 50
    /** The box as stored: an open side stays open until it is the one moved. */
    const stored = (d: Drag): SectionBox => {
      const from = start ?? live.current.box, next = { min: [...from.min], max: [...from.max] }
      for (const s of ['min', 'max'] as const) if (d.now[s][d.axis] !== d.start[s][d.axis]) next[s][d.axis] = d.now[s][d.axis]
      return next
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== el) return
      const f = hit(e)
      if (!f) return
      const b = live.current.shown, from = along(e, centre(b, f), f.axis)
      if (from === null) return
      e.stopPropagation(); e.preventDefault()
      start = live.current.box; wrote = performance.now()
      setDrag({ ...f, start: b, now: b, from })
    }
    const move = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d) {
        if (e.target !== el || e.buttons) return
        const f = hit(e)
        // Over an arrow the results under it stay quiet.
        if (f) { e.stopPropagation(); useResultHover.setState({ hover: null }) }
        setHover((h) => { if (same(h, f)) return h; el.style.cursor = f ? 'move' : ''; return f })
        invalidate()
        return
      }
      e.stopPropagation()
      const at = along(e, centre(d.start, d), d.axis)
      if (at === null) return
      const next = { ...d, now: dragBox(d.start, d.axis, d.side, at - d.from, extent, e.shiftKey) }
      setDrag(next); invalidate()
      if (performance.now() - wrote > every) { setBox(stored(next)); wrote = performance.now() }
    }
    const up = (e: PointerEvent) => {
      const d = live.current.drag
      if (!d) return
      e.stopPropagation(); suppress = true
      setBox(stored(d)); setDrag(null); start = null; invalidate()
    }
    const click = (e: MouseEvent) => { if (suppress) { suppress = false; e.stopPropagation(); e.preventDefault() } }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && live.current.drag) { e.stopPropagation(); if (start) setBox(start); setDrag(null); start = null; invalidate() } }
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
  }, [active, camera, gl, invalidate, extent])

  // The box's edges: two corners joined where they differ along one axis only.
  const frame = useSegmentLines(12, color, 1.5)
  useEffect(() => {
    frame.write((buf) => {
      buf.fill(0)
      let o = 0
      for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) if (!(i & (1 << k))) for (const c of [i, i | (1 << k)]) { buf.set([0, 1, 2].map((q) => (c & (1 << q) ? shown.max[q] : shown.min[q])), o); o += 3 }
    })
    invalidate()
  })
  const lit = drag ?? hover
  const at = drag && centre(shown, drag)
  return (
    <>
      <primitive object={frame.lines} />
      {active && faces.map((f) => (
        <ScreenSize key={`${f.axis}${f.side}`} position={centre(shown, f)} rotation={TURN[f.axis]} px={same(lit, f) ? 1.3 : 1}>
          {[1, -1].map((s) => (
            <mesh key={s} position={[0, 8 * s, 0]} rotation={[s > 0 ? 0 : Math.PI, 0, 0]} raycast={noRaycast} renderOrder={12}>
              <coneGeometry args={[6, 11, 16]} />
              <meshBasicMaterial color={same(lit, f) ? ACTIVE : color} depthTest={false} transparent />
            </mesh>
          ))}
        </ScreenSize>
      ))}
      {drag && at && <SceneLabels labels={[{ position: at, text: `${AXES[drag.axis]} ${fmt(units.toDisplay('length', shown[drag.side][drag.axis]))} ${units.active ? units.symbol('length') : ''}`.trim() }]} style={LABEL_STYLE} />}
    </>
  )
}
const noRaycast = () => {}

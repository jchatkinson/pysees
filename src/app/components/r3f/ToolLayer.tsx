import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { Line } from '@react-three/drei'
import { Plane, Raycaster, Vector2, Vector3 } from 'three'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import type { ElementEntity, NodeEntity } from '@/app/types/model'
import { planElevation, gridSlab, type ViewMode } from '@/app/lib/editor/viewSlice'
import type { P3 } from '@/app/lib/editor/draw'
import { useUnits } from '@/app/lib/units/useUnits'
import { shouldIgnoreHotkeys } from '@/app/lib/hotkeys'
import { bayAt, bayLines, cellAt, gridPoints, inGridSlab, pickSnap, snapPoints, workElevations, type Screen, type SnapPoint } from '@/app/lib/editor/snap'
import { levelElevations } from '@/app/lib/levels'
import { ScreenSize } from './ScreenSize'
import type { StoryCopy } from '@/app/lib/ops/draw'
import { areaContaining, wallOutline } from '@/app/lib/areas'
import { drawnCut } from '@/app/lib/sectionCuts'

const PICK_SHEET = '#db2777'

/** Picks so far for the underlay tool: sheet points in magenta, align targets in blue with a dashed line from their sheet point, a crop rectangle. */
function UnderlayPickPreview({ hover, z }: { hover: P3 | null; z: number }) {
  const preview = useSceneStyle().colors.toolPreview
  const pick = useAppStore((s) => s.underlayPick)
  if (!pick) return null
  const noRaycast = () => null
  const pts: P3[] = pick.points.map((p) => [p[0], p[1], z])
  const all = hover && pts.length < (pick.kind === 'align' ? 4 : 2) ? [...pts, hover] : pts
  const isTarget = (i: number) => pick.kind === 'align' && i % 2 === 1
  const lines: P3[][] = []
  if (pick.kind === 'calibrate' && all.length >= 2) lines.push([all[0], all[1]])
  if (pick.kind === 'align') for (let i = 1; i < all.length; i += 2) lines.push([all[i - 1], all[i]])
  if (pick.kind === 'crop' && all.length >= 2) { const [a, b] = all; lines.push([a, [b[0], a[1], z], b, [a[0], b[1], z], a]) }
  return (
    <>
      {lines.map((l, i) => <Line key={i} points={l} color={PICK_SHEET} lineWidth={2} dashed={pick.kind === 'align'} dashSize={6} gapSize={4} raycast={noRaycast} />)}
      {pts.map((p, i) => (
        <ScreenSize key={i} position={p}><mesh raycast={noRaycast}><boxGeometry args={[7, 7, 7]} /><meshBasicMaterial color={isTarget(i) ? preview : PICK_SHEET} /></mesh></ScreenSize>
      ))}
    </>
  )
}

const SNAP_PX = 12
type Hover = { point: P3 | null; snap: SnapPoint | null; bay: [P3, P3] | null; cell?: P3[] | null }
const NO_HOVER: Hover = { point: null, snap: null, bay: null }
const SNAP_COLOR: Record<SnapPoint['kind'], string> = { node: '#16a34a', grid: '#2563eb', mid: '#d97706' }

/** Round a point on the work plane to `step`, only along global axes lying in the plane (a skewed elevation keeps its x/y). */
function roundToIncrement(p: P3, normal: Vector3, step: number): P3 {
  const n = [normal.x, normal.y, normal.z]
  return p.map((v, i) => (Math.abs(n[i]) < 1e-9 && n.filter((c) => Math.abs(c) > 1e-9).length === 1 ? Math.round(v / step) * step : v)).map((v) => Number(v.toPrecision(12))) as P3
}

/** The plane a view draws on: the plan's level, the elevation grid's vertical plane, the XY plane in 2D, else ground (z = 0). */
function workPlane(mode: ViewMode, ndm: 2 | 3, levels: ReturnType<typeof useAppStore.getState>['levels'], grids: ReturnType<typeof useAppStore.getState>['gridlines']): Plane {
  if (ndm === 2) return new Plane(new Vector3(0, 0, 1), 0)
  if (mode.kind === 'plan') return new Plane(new Vector3(0, 0, 1), -planElevation(levels, mode.level))
  if (mode.kind === 'elevation') {
    const slab = mode.gridId === null ? null : gridSlab(grids, mode.gridId, 0)
    if (!slab) return new Plane(new Vector3(0, 1, 0), 0)
    const n = new Vector3(slab.normal.x, slab.normal.y, 0)
    return new Plane(n, -(n.x * slab.origin.x + n.y * slab.origin.y))
  }
  return new Plane(new Vector3(0, 0, 1), 0)
}

/**
 * The active draw tool: turns pointer moves into a snapped point (or the bay under the cursor), draws the preview, and on click
 * commits the tool's writes as one undo step. Frame draws a chain of members (right-click or Esc ends it); quick beams/columns fill
 * the bay under the cursor; support fixes the node under the cursor with the chosen preset.
 */
export function ToolLayer({ mode, nodes, elements, ndm }: { mode: ViewMode; nodes: Map<number, NodeEntity>; elements: Map<number, ElementEntity>; ndm: 2 | 3 }) {
  const PREVIEW = useSceneStyle().colors.toolPreview
  const tool = useAppStore((s) => s.activeTool)
  const template = useAppStore((s) => s.drawTemplate)
  const preset = useAppStore((s) => s.supportPreset)
  const levels = useAppStore((s) => s.levels)
  const grids = useAppStore((s) => s.gridlines)
  const { camera, gl, size } = useThree()
  const [hover, setHover] = useState<Hover>(NO_HOVER)
  const [start, setStart] = useState<P3 | null>(null)
  // The floor tool's outline so far (its last point is also `start`).
  const [poly, setPoly] = useState<P3[]>([])
  const shift = useRef(false)
  const last = useRef<P3 | null>(null)
  const units = useUnits()

  const plane = useMemo(() => workPlane(mode, ndm, levels, grids), [mode, ndm, levels, grids])
  const snaps = useMemo(() => {
    const keep = (p: P3) => (mode.kind === 'elevation' && mode.gridId !== null ? inGridSlab(grids, mode.gridId, p, 1e-6) : true)
    return snapPoints(nodes, elements, gridPoints(grids, workElevations(mode, levels), ndm, keep))
  }, [nodes, elements, grids, levels, mode, ndm])
  // Free (unsnapped) points land on a drawing increment: 1/100 of the model's order of magnitude (0.1 for a 10 m model).
  const increment = useMemo(() => {
    let extent = 0
    for (const n of nodes.values()) for (const c of n.coords) extent = Math.max(extent, Math.abs(c))
    for (const g of grids) for (const c of [...g.start, ...g.end]) extent = Math.max(extent, Math.abs(c))
    return 10 ** (Math.floor(Math.log10(Math.max(extent, 1))) - 2)
  }, [nodes, grids])
  const beamLines = useMemo(() => bayLines('beam', mode, grids, levels, ndm), [mode, grids, levels, ndm])
  const columnLines = useMemo(() => bayLines('column', mode, grids, levels, ndm), [mode, grids, levels, ndm])

  const [seenTool, setSeenTool] = useState(tool)
  if (seenTool !== tool) { setSeenTool(tool); setStart(null); setPoly([]); setHover(NO_HOVER) }
  // A typed length belongs to the chain it was typed for.
  useEffect(() => { useAppStore.getState().setToolInput('') }, [start, tool])
  // The section-cut tool runs over the Results panel, so its hint goes to the status line.
  useEffect(() => { if (tool === 'sectionCut') useAppStore.getState().setStatus(ndm === 2 || mode.kind !== '3d' ? 'Section cut: click the two ends of the cut line. Esc leaves.' : 'Switch to a plan or an elevation to draw a section cut.') }, [tool, ndm, mode.kind])

  useEffect(() => {
    if (tool === 'select') return
    const el = gl.domElement
    const project = (p: P3): Screen | null => {
      const v = new Vector3(...p).project(camera)
      return v.z > 1 ? null : { x: (v.x + 1) * 0.5 * size.width, y: (1 - v.y) * 0.5 * size.height }
    }
    const read = (e: PointerEvent | MouseEvent): Hover => {
      const r = el.getBoundingClientRect()
      const cursor = { x: e.clientX - r.left, y: e.clientY - r.top }
      const ray = new Raycaster()
      ray.setFromCamera(new Vector2((cursor.x / r.width) * 2 - 1, -(cursor.y / r.height) * 2 + 1), camera)
      const hit = ray.ray.intersectPlane(plane, new Vector3())
      const s = useAppStore.getState()
      if (tool === 'underlay') {
        // Points on the sheet are taken as clicked (no drawing increment); an align target snaps to grids and nodes.
        const target = s.underlayPick?.kind === 'align' && s.underlayPick.points.length % 2 === 1
        const snap = target ? pickSnap(snaps, project, cursor, SNAP_PX) : null
        return { point: snap?.p ?? (hit ? [hit.x, hit.y, hit.z] : null), snap, bay: null }
      }
      const onPlane: P3 | null = hit ? roundToIncrement([hit.x, hit.y, hit.z], plane.normal, increment) : null
      if (tool === 'shell' || (tool === 'area' && s.areaShape === 'cell')) return { point: null, snap: null, bay: null, cell: onPlane ? cellAt(mode, s.gridlines, s.levels, onPlane) : null }
      if (tool === 'quickBeam' || (tool === 'quickColumn' && mode.kind !== 'plan')) {
        return { point: null, snap: null, bay: onPlane ? bayAt(tool === 'quickBeam' ? beamLines : columnLines, onPlane, project, cursor, SNAP_PX) : null }
      }
      if (tool === 'quickColumn') {
        // A column at the snapped point (node, grid intersection, midpoint) or anywhere on the plan, from the level below up to this one.
        const snap = pickSnap(snaps, project, cursor, SNAP_PX)
        const level = mode.kind === 'plan' ? mode.level : -1
        const p = snap?.p ?? onPlane
        if (!p || level < 0) return { point: null, snap, bay: null }
        const z0 = level === 0 ? 0 : levelElevations(s.levels)[level - 1]
        return { point: p, snap, bay: [[p[0], p[1], z0], [p[0], p[1], planElevation(s.levels, level)]] as [P3, P3] }
      }
      const snap = pickSnap(snaps, project, cursor, SNAP_PX, tool === 'support' ? ['node'] : undefined)
      let point = snap?.p ?? (tool === 'support' ? null : onPlane)
      // Shift locks the segment to the nearer global axis from the chain's start.
      if (point && !snap && start && shift.current) {
        const d = [point[0] - start[0], point[1] - start[1], point[2] - start[2]]
        const k = d.map(Math.abs).indexOf(Math.max(...d.map(Math.abs)))
        point = start.map((v, i) => (i === k ? point![i] : v)) as P3
      }
      return { point, snap, bay: null }
    }
    // With "all stories" in a plan, the same geometry is drawn on every story, mapped level to level (one operation, one undo step).
    const story = (): StoryCopy | undefined => {
      const s = useAppStore.getState()
      return s.drawAllStories && mode.kind === 'plan' && mode.level >= 0 ? { from: mode.level, to: s.levels.map((_, j) => j) } : undefined
    }
    const onMove = (e: PointerEvent) => { shift.current = e.shiftKey; const h = read(e); last.current = h.point; setHover(h) }
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0) return
      const h = read(e)
      if (tool === 'underlay') { if (h.point) useAppStore.getState().addUnderlayPickPoint([h.point[0], h.point[1]]); return }
      if (tool === 'support') {
        if (h.snap?.nodeId !== undefined) runOp('assign.support', { nodes: [h.snap.nodeId], preset })
        return
      }
      if (tool === 'shell') {
        const s = useAppStore.getState(), cell = h.cell, t = s.shellTemplate
        if (cell && t) runOp('draw.shell', { template: t, cell, divisions: s.shellDivisions, story: story() })
        return
      }
      if (tool === 'area' && useAppStore.getState().areaShape === 'cell') {
        const s = useAppStore.getState(), cell = h.cell, t = s.areaTemplate
        if (cell && t) runOp('draw.area', { template: t, points: cell, story: story() })
        return
      }
      if (!template && (tool === 'quickBeam' || tool === 'quickColumn')) { useAppStore.getState().setStatus('Pick a frame property to draw with first.'); return }
      if (!template && tool !== 'studWall' && tool !== 'floor' && tool !== 'area' && tool !== 'sectionCut') return
      if (template && (tool === 'quickBeam' || tool === 'quickColumn')) { if (h.bay) runOp('draw.member', { template, a: h.bay[0], b: h.bay[1], story: story() }); return }
      if (!h.point) return
      place(h.point)
    }
    // A joist floor through the outline's points at the plan's level (coincident nodes merge, so it shares the walls' top corners).
    // An area (or an opening in the area under it) through the outline's points, in a plan or an elevation.
    const finish = (pts: P3[]) => {
      const s = useAppStore.getState()
      if (tool === 'sectionCut') {
        const eye = camera.getWorldDirection(new Vector3()).negate()
        const cut = drawnCut(pts, mode, ndm, s.gridlines, [eye.x, eye.y, eye.z])
        if (cut) { const id = Math.max(0, ...s.sectionCuts.map((c) => c.id)) + 1; runOp('sectionCuts.set', { cuts: [...s.sectionCuts, { id, name: `Cut ${id}`, ...cut }] }) }
        setPoly([]); setStart(null)
        return
      }
      if (tool === 'area' && pts.length >= 3) {
        if (s.areaShape === 'opening') {
          const id = areaContaining(s.model, pts)
          if (id === null) s.setStatus('Draw the opening inside an area, in its plane.')
          else runOp('area.opening', { id, points: pts })
        } else if (s.areaTemplate) runOp('draw.area', { template: s.areaTemplate, points: pts, story: story() })
      } else if (tool === 'floor' && s.floorTemplate && pts.length >= 3) runOp('draw.floor', { template: s.floorTemplate, points: pts, story: story() })
      setPoly([]); setStart(null)
    }
    const place = (p: P3) => {
      if (tool === 'sectionCut') {
        if (ndm === 3 && mode.kind === '3d') { useAppStore.getState().setStatus('Switch to a plan or an elevation to draw a section cut.'); return }
        if (start) finish([start, p])
        else setStart(p)
        return
      }
      if (tool === 'area' && useAppStore.getState().areaShape === 'wall') {
        // A chain of walls along the clicked line, each an area from the level below up to the plan's level.
        const s = useAppStore.getState()
        if (mode.kind !== 'plan' || mode.level < 0) { s.setStatus('Draw walls in a plan above the base.'); return }
        if (!s.areaTemplate) { s.setStatus('Pick a plate section to draw with first.'); return }
        if (start) runOp('draw.area', { template: s.areaTemplate, points: wallOutline(start, p, [0, ...levelElevations(s.levels)][mode.level], p[2]), story: story() })
        setStart(p)
        return
      }
      if (tool === 'floor' || tool === 'area') {
        if (tool === 'floor' && (mode.kind !== 'plan' || mode.level < 0 || !useAppStore.getState().floorTemplate)) return
        if (tool === 'area' && useAppStore.getState().areaShape !== 'opening' && !useAppStore.getState().areaTemplate) return
        // Clicking the first point again closes the outline.
        const a = poly.length >= 3 ? project(poly[0]) : null, q = project(p)
        if (a && q && Math.hypot(a.x - q.x, a.y - q.y) <= SNAP_PX) { finish(poly); return }
        setPoly([...poly, p]); setStart(p)
        return
      }
      if (start && tool === 'studWall') {
        // A wall spans the shown story: from the level below (the base under the first story) up to the plan's level.
        const s = useAppStore.getState(), t = s.wallTemplate, a = start
        if (!t || mode.kind !== 'plan' || mode.level < 0) return
        const below = [0, ...levelElevations(s.levels)][mode.level]
        runOp('draw.studWall', { template: t, a, b: p, base: below, story: story() })
      } else if (start && template) runOp('draw.member', { template, a: start, b: p, story: story() })
      setStart(p)
    }
    const onContext = (e: MouseEvent) => {
      if ((tool === 'floor' || tool === 'area') && poly.length) { e.preventDefault(); if (poly.length >= 3) finish(poly); else { setPoly([]); setStart(null) } return }
      if (start) { e.preventDefault(); setStart(null) }
    }
    // Typing after the first point of a chain enters a length (`6`, `6 ft`); Enter places the next point that far towards the cursor.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') shift.current = e.type === 'keydown'
      if (e.type !== 'keydown' || shouldIgnoreHotkeys(e.target)) return
      const s = useAppStore.getState()
      const consume = () => { e.preventDefault(); e.stopImmediatePropagation() }
      if (tool === 'underlay') {
        if (e.key === 'Escape') s.setActiveTool('select')
        // Enter after the first align pair moves the sheet without rotating it.
        if (e.key === 'Enter' && s.underlayPick?.kind === 'align' && s.underlayPick.points.length === 2) { consume(); s.applyUnderlayPick() }
        return
      }
      const wallChain = tool === 'area' && s.areaShape === 'wall'
      const typing = (tool === 'frame' || tool === 'studWall' || wallChain) && start && !e.ctrlKey && !e.metaKey && !e.altKey
      if (typing && /^[0-9.,'"a-zA-Z ]$/.test(e.key) && (s.toolInput !== '' || /[0-9.]/.test(e.key))) { consume(); s.setToolInput(s.toolInput + e.key); return }
      if (typing && e.key === 'Backspace' && s.toolInput) { consume(); s.setToolInput(s.toolInput.slice(0, -1)); return }
      if (e.key === 'Enter' && typing && s.toolInput) {
        consume()
        const len = units.parse('length', s.toolInput)
        s.setToolInput('')
        const to = last.current
        if (len === null || !start) return
        const d = to ? [to[0] - start[0], to[1] - start[1], to[2] - start[2]] : [1, 0, 0]
        const n = Math.hypot(d[0], d[1], d[2]) || 1
        place([start[0] + (d[0] / n) * len, start[1] + (d[1] / n) * len, start[2] + (d[2] / n) * len])
        return
      }
      if (e.key !== 'Escape' && e.key !== 'Enter') return
      if (tool === 'floor' || (tool === 'area' && !wallChain)) {
        if (e.key === 'Enter' && poly.length >= 3) finish(poly)
        else if (poly.length) { setPoly([]); setStart(null) }
        else if (e.key === 'Escape') s.setActiveTool('select')
        return
      }
      if (s.toolInput) { consume(); s.setToolInput(''); return }
      if (start) setStart(null)
      else if (e.key === 'Escape') s.setActiveTool('select')
    }
    const onLeave = () => setHover(NO_HOVER)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('click', onClick)
    el.addEventListener('contextmenu', onContext)
    el.addEventListener('pointerleave', onLeave)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('keyup', onKey)
    return () => {
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('click', onClick)
      el.removeEventListener('contextmenu', onContext)
      el.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey)
    }
  }, [tool, template, preset, camera, gl, size, plane, snaps, beamLines, columnLines, mode, ndm, start, poly, units, increment])

  if (tool === 'select') return null
  const noRaycast = () => null
  return (
    <>
      {tool === 'underlay' && <UnderlayPickPreview hover={hover.point} z={plane.normal.z ? -plane.constant / plane.normal.z : 0} />}
      {start && hover.point && <Line points={[start, hover.point]} color={PREVIEW} lineWidth={2} raycast={noRaycast} />}
      {poly.length >= 2 && <Line points={poly} color={PREVIEW} lineWidth={2} raycast={noRaycast} />}
      {poly.length >= 2 && hover.point && tool !== 'sectionCut' && <Line points={[hover.point, poly[0]]} color={PREVIEW} lineWidth={1} dashed dashSize={6} gapSize={4} transparent opacity={0.6} raycast={noRaycast} />}
      {start && <ScreenSize position={start}><mesh raycast={noRaycast}><boxGeometry args={[7, 7, 7]} /><meshBasicMaterial color={PREVIEW} /></mesh></ScreenSize>}
      {hover.cell && <Line points={[...hover.cell, hover.cell[0]]} color={PREVIEW} lineWidth={3} transparent opacity={0.7} raycast={noRaycast} />}
      {hover.bay && <Line points={hover.bay} color={PREVIEW} lineWidth={4} transparent opacity={0.6} raycast={noRaycast} />}
      {/* A column seen end-on in a plan: a marker where it will stand. */}
      {tool === 'quickColumn' && mode.kind === 'plan' && hover.bay && <ScreenSize position={hover.bay[1]}><mesh raycast={noRaycast}><boxGeometry args={[9, 9, 9]} /><meshBasicMaterial color={PREVIEW} transparent opacity={0.6} /></mesh></ScreenSize>}
      {hover.snap && (
        <ScreenSize position={hover.snap.p}>
          <Line points={[[-7, -7, 0], [7, -7, 0], [7, 7, 0], [-7, 7, 0], [-7, -7, 0]]} color={SNAP_COLOR[hover.snap.kind]} lineWidth={2} raycast={noRaycast} />
        </ScreenSize>
      )}
    </>
  )
}

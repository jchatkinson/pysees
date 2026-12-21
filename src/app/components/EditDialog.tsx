import { useState } from 'react'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { runOp, useAppStore, type EditDialogKind } from '@/app/store/useAppStore'
import { useUnits } from '@/app/lib/units/useUnits'
import type { Category, UnitContext } from '@/app/lib/units/units'
import type { P3 } from '@/app/lib/editor/draw'
import type { MeshOptions } from '@/app/lib/editor/meshShells'
import type { TriElement } from '@/app/lib/areas'
import type { ParamsOf } from '@/app/lib/ops/registry'
import { EDIT_DIALOG_OPS } from '@/app/components/ribbon/commands'
import type { OpResult } from '@/app/lib/ops/types'
import { Checkbox } from '@/app/components/ui/checkbox'
import { ToggleGroup, ToggleGroupItem } from '@/app/components/ui/toggle-group'
import { sourceStory } from '@/app/lib/ops/edit'
import { levelElevations } from '@/app/lib/levels'
import { localAxesAngle } from '@/app/lib/editor/memberAxes'

const TITLES: Record<EditDialogKind, [string, string]> = {
  move: ['Move', 'Move the selected nodes and members by an offset. Members attached from outside the selection stretch to follow.'],
  copy: ['Copy / replicate', 'Copy the selection by an offset, as many times as you like, or to the stories you pick. New nodes merge with existing ones; supports and masses come along.'],
  mirror: ['Mirror', 'Copy the selection reflected across a plane.'],
  divide: ['Divide members', 'Split each selected member into equal parts. Element loads move to the parts.'],
  mesh: ['Mesh shells', 'Re-mesh the selected shells. Selected neighbours keep sharing their nodes; element loads move to the parts.'],
  soil: ['Soil springs', 'Winkler springs on the selected areas and shells (a subgrade modulus) or members (per length), made at the analysis mesh nodes when the model runs: each node gets the modulus times its tributary area or length, to a fixed ground node. Compression-only springs let the structure lift off.'],
  nodeSpring: ['Node springs', 'A spring from each selected node to a new fixed node at its place (a zero-length element). Compression-only resists the node moving toward the negative side of the axis.'],
  frameMesh: ['Auto mesh members', 'Split the selected members when the model runs (they stay whole here): where other auto-meshed members cross them and nodes lie on them, and into pieces no longer than a maximum length. Areas always split the members that meet them.'],
  releases: ['End releases', 'Release the end moments of the selected elastic beam-columns (a pin at end i, end j or both). Their forces in a released direction are zero at that end; a joint where every member is released needs a support or another member to hold its rotation.'],
  offsets: ['End offsets', 'Rigid zones at the ends of the selected members: the member deforms only between the offset points, joined to its nodes by rigid arms, and reports its forces at the faces. Auto takes each end\'s reach from the sections of the members it frames into, times the rigid-zone factor (0 none, 1 fully rigid joint).'],
  localAxes: ['Local axes', 'Turn the selected members\' local y and z axes about their length, from the default orientation (right-hand rule about local x; 0 restores the default), or give the vecxz vector of their transformation directly. Member loads on them keep their global direction.'],
  nodalLoad: ['Nodal load', 'Add a load to each selected node in a load pattern (global directions).'],
  memberLoad: ['Member load', 'Add a uniform load on the selected members in a load pattern (local axes: wy, wz across, wx along).'],
}

/** The form's text from the operation's last parameters this session (in display units), so a dialog opens where it was left. */
function lastText(kind: EditDialogKind, last: unknown, u: UnitContext, ndm: 2 | 3, ndf: number): Record<string, string> {
  const t: Record<string, string> = { count: '1', n: '2', axis: '0', c: '0', factor: '0.5' }
  if (!last) return t
  const len = (v: number) => String(Number(u.toDisplay('length', v).toPrecision(12)))
  const p = last as Partial<ParamsOf<'edit.copy'> & ParamsOf<'edit.mirror'> & ParamsOf<'edit.divide'> & ParamsOf<'edit.mesh'>>
  if ((kind === 'move' || kind === 'copy') && p.offset) ['x', 'y', 'z'].forEach((a, i) => { t[`d${a}`] = len(p.offset![i]) })
  if (kind === 'copy' && p.count) t.count = String(p.count)
  if (kind === 'mirror' && p.axis !== undefined && p.at !== undefined) { t.axis = String(p.axis); t.c = len(p.at) }
  if (kind === 'divide' && p.n) t.n = String(p.n)
  if (kind === 'frameMesh' && (last as ParamsOf<'assign.frameMesh'>).maxLength) t.max = len((last as ParamsOf<'assign.frameMesh'>).maxLength!)
  if (kind === 'offsets') { const o = last as ParamsOf<'assign.offsets'>; t.factor = String(o.factor ?? 0.5); if (o.lengthI !== undefined) t.lengthI = len(o.lengthI); if (o.lengthJ !== undefined) t.lengthJ = len(o.lengthJ) }
  if (kind === 'localAxes') { const a = last as ParamsOf<'assign.localAxes'>; if (a.angle !== undefined) t.angle = String(a.angle); if (a.vecxz) ['vx', 'vy', 'vz'].forEach((k, i) => { t[k] = String(a.vecxz![i]) }) }
  if (kind === 'mesh' && p.options) { t.n = String(p.options.n); if (p.options.size) t.size = len(p.options.size) }
  if (kind === 'nodalLoad') { const v = (last as ParamsOf<'assign.nodalLoad'>).values; (ndm === 2 ? ['Fx', 'Fy', 'Mz'] : ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz']).slice(0, ndf).forEach((l, i) => { if (v?.[i] !== undefined) t[l] = String(Number(u.toDisplay(i < ndm ? 'force' : 'moment', v[i]).toPrecision(12))) }) }
  if (kind === 'memberLoad') { const w = (last as ParamsOf<'assign.memberLoad'>).w; if (w) for (const k of ['wy', 'wz', 'wx'] as const) t[k] = String(Number(u.toDisplay('forcePerLength', w[k]).toPrecision(12))) }
  return t
}

/** The Edit / Assign dialogs: each gathers its operation's parameters and runs it on the current selection (one undo step). */
export function EditDialog() {
  const kind = useAppStore((s) => s.editDialog)
  const setKind = useAppStore((s) => s.setEditDialog)
  return (
    <Dialog open={kind !== null} onOpenChange={(open) => { if (!open) setKind(null) }}>
      {kind && (
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{TITLES[kind][0]}</DialogTitle>
            <DialogDescription>{TITLES[kind][1]}</DialogDescription>
          </DialogHeader>
          <EditForm key={kind} kind={kind} onDone={() => setKind(null)} />
        </DialogContent>
      )}
    </Dialog>
  )
}

function EditForm({ kind, onDone }: { kind: EditDialogKind; onDone: () => void }) {
  const s = useAppStore()
  const units = useUnits()
  const ndm = s.model.config?.ndm === 2 ? 2 : 3
  const ndf = s.model.config?.ndf ?? 6
  const sel = { nodes: s.selectedNodeIds, elements: s.selectedElementIds }
  const last = s.lastParams[EDIT_DIALOG_OPS[kind]]
  const [text, setText] = useState<Record<string, string>>(() => {
    const t = lastText(kind, last, units, ndm, ndf)
    // Local axes open on the selected members' own angle when they share one.
    const angles = kind === 'localAxes' ? [...new Set(sel.elements.map((id) => s.model.elements.get(id)).filter((e) => !!e && /BeamColumn$/i.test(e.eleType)).map((e) => localAxesAngle(s.model, e!)))] : []
    if (angles.length === 1 && angles[0] !== null) t.angle = String(angles[0])
    return t
  })
  const [axesMode, setAxesMode] = useState<'angle' | 'vecxz'>(() => ((last as ParamsOf<'assign.localAxes'> | undefined)?.vecxz ? 'vecxz' : 'angle'))
  const [frameJoints, setFrameJoints] = useState(() => (last as ParamsOf<'assign.frameMesh'> | undefined)?.atIntersections ?? true)
  const [frameOff, setFrameOff] = useState(false)
  const [release, setRelease] = useState(() => { const r = last as ParamsOf<'assign.releases'> | undefined; return { z: r?.z ?? 3, y: r?.y ?? r?.z ?? 3 } })
  const [offsetMode, setOffsetMode] = useState<ParamsOf<'assign.offsets'>['mode']>(() => (last as ParamsOf<'assign.offsets'> | undefined)?.mode ?? 'auto')
  // Soil springs: on the selected areas and shells, or members; the axis or the shell normal; linear or compression only.
  const hasSurface = sel.elements.some((id) => { const e = s.model.elements.get(id); return !!e && (e.eleType === 'area' || /^Shell/.test(e.eleType)) })
  const [soilKind, setSoilKind] = useState<'area' | 'line'>(() => (hasSurface ? 'area' : 'line'))
  const [soilDir, setSoilDir] = useState<string>(() => (last as { spring?: { dir?: string }; dir?: string } | undefined)?.spring?.dir ?? (last as { dir?: string } | undefined)?.dir ?? 'normal')
  const [soilBehavior, setSoilBehavior] = useState<'linear' | 'compression'>(() => (last as { spring?: { behavior?: 'linear' | 'compression' }; behavior?: 'linear' | 'compression' } | undefined)?.spring?.behavior ?? (last as { behavior?: 'linear' | 'compression' } | undefined)?.behavior ?? 'compression')
  const [soilFront, setSoilFront] = useState(false)
  // The directions the spring can take here (a shell normal only for areas and shells), and the chosen one, or the last axis.
  const dirs = [...(kind === 'soil' && soilKind === 'area' ? [{ value: 'normal', label: 'Shell normal' }] : []), ...(ndm === 3 ? ['x', 'y', 'z'] : ['x', 'y']).map((a) => ({ value: a, label: `Global ${a.toUpperCase()}` }))]
  const springDir = dirs.some((d) => d.value === soilDir) ? soilDir : dirs[dirs.length - 1].value
  const [soilOff, setSoilOff] = useState(false)
  const [mesh, setMesh] = useState<Pick<MeshOptions, 'mode' | 'shape' | 'connect' | 'triElement'>>(() => { const o = (last as ParamsOf<'edit.mesh'> | undefined)?.options; return o ? { mode: o.mode, shape: o.shape, connect: o.connect, triElement: o.triElement } : { mode: 'divide', shape: 'quad', connect: true } })
  const [patternId, setPatternId] = useState(() => { const lp = (last as { pattern?: number } | undefined)?.pattern; return String(lp !== undefined && s.model.patterns.has(lp) ? lp : [...s.model.patterns.keys()][0] ?? '') })
  // Copy to stories (3D models with levels): the stories picked, the selection's own one shown but not pickable.
  const lastStories = kind === 'copy' ? (last as { stories?: number[] } | undefined)?.stories : undefined
  const storyMode = kind === 'copy' && ndm === 3 && s.levels.length > 1
  const [copyTo, setCopyTo] = useState<'offset' | 'stories'>(() => (storyMode && lastStories ? 'stories' : 'offset'))
  const [stories, setStories] = useState<Set<number>>(() => new Set(lastStories ?? []))
  const from = storyMode ? sourceStory(s.model, s.levels, sel) : null
  const [error, setError] = useState('')
  const num = (key: string, cat: Category | null) => (cat ? units.parse(cat, text[key] ?? '0') : Number(text[key] ?? '0'))
  const field = (key: string, label: string, cat: Category | null) => (
    <label key={key} className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
      <span>{label}</span>
      <Input className="h-7 text-xs" value={text[key] ?? ''} placeholder={cat && units.active ? `0 ${units.symbol(cat)}` : '0'} onChange={(e) => setText({ ...text, [key]: e.target.value })} />
    </label>
  )
  const axes = ndm === 3 ? ['x', 'y', 'z'] : ['x', 'y']
  const offset = (): P3 | null => { const v = axes.map((a) => num(`d${a}`, 'length')); return v.some((x) => x === null || !Number.isFinite(x)) ? null : [v[0]!, v[1]!, v[2] ?? 0] }
  const patterns = [...s.model.patterns.values()].filter((p) => p.patternType === 'Plain').map((p) => ({ value: String(p.id), label: p.name ?? `Pattern ${p.id}` }))
  const dofLabels = (ndm === 2 ? ['Fx', 'Fy', 'Mz'] : ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz']).slice(0, ndf)

  const apply = () => {
    setError('')
    const run = (r: OpResult<unknown>) => { const e = r.diagnostics?.find((d) => d.severity === 'error'); if (e) setError(e.message); else onDone() }
    if (kind === 'copy' && copyTo === 'stories') return run(runOp('edit.copy', { ...sel, stories: [...stories].filter((j) => j !== from).sort((a, b) => a - b) }))
    if (kind === 'move' || kind === 'copy') {
      const d = offset()
      if (!d) return setError('Enter numbers for the offset.')
      if (kind === 'move') return run(runOp('edit.move', { ...sel, offset: d }))
      return run(runOp('edit.copy', { ...sel, offset: d, count: Math.round(Number(text.count)) }))
    }
    if (kind === 'mirror') {
      const c = num('c', 'length')
      if (c === null) return setError('Enter the plane position.')
      return run(runOp('edit.mirror', { ...sel, axis: Number(text.axis) as 0 | 1 | 2, at: c }))
    }
    if (kind === 'divide') return run(runOp('edit.divide', { elements: sel.elements, n: Math.round(Number(text.n)) }))
    if (kind === 'soil') {
      const dir = springDir
      if (soilOff) return run(runOp('assign.soil', { elements: sel.elements, kind: soilKind, spring: null }))
      const k = num('k', soilKind === 'area' ? 'subgradeModulus' : 'lineStiffness')
      if (k === null || !(k > 0)) return setError('Enter a positive modulus.')
      return run(runOp('assign.soil', { elements: sel.elements, kind: soilKind, spring: { k, behavior: soilBehavior, dir: dir as 'normal' | 'x' | 'y' | 'z', ...(soilFront && dir === 'normal' ? { front: true } : {}) } }))
    }
    if (kind === 'nodeSpring') {
      const k = num('k', 'forcePerLength')
      if (k === null || !(k > 0)) return setError('Enter a positive stiffness.')
      const dir = springDir as 'x' | 'y' | 'z'
      return run(runOp('assign.nodeSpring', { nodes: sel.nodes, k, dir, behavior: soilBehavior }))
    }
    if (kind === 'frameMesh') {
      const max = text.max?.trim() ? num('max', 'length') : undefined
      if (max === null) return setError('Enter a positive maximum length, or leave it blank.')
      return run(runOp('assign.frameMesh', { elements: sel.elements, atIntersections: frameJoints, maxLength: max, off: frameOff }))
    }
    if (kind === 'releases') return run(runOp('assign.releases', { elements: sel.elements, z: release.z, ...(ndm === 3 ? { y: release.y } : {}) }))
    if (kind === 'offsets') {
      if (offsetMode === 'none') return run(runOp('assign.offsets', { elements: sel.elements, mode: 'none' }))
      if (offsetMode === 'auto') { const f = Number(text.factor); return run(runOp('assign.offsets', { elements: sel.elements, mode: 'auto', factor: f })) }
      const a = num('lengthI', 'length'), b = num('lengthJ', 'length')
      if (a === null || b === null) return setError('Enter the offset lengths.')
      return run(runOp('assign.offsets', { elements: sel.elements, mode: 'length', lengthI: a, lengthJ: b }))
    }
    if (kind === 'localAxes') {
      if (axesMode === 'angle') { const a = Number(text.angle ?? ''); if (!text.angle?.trim() || !Number.isFinite(a)) return setError('Enter the angle in degrees.'); return run(runOp('assign.localAxes', { elements: sel.elements, angle: a })) }
      const v = ['vx', 'vy', 'vz'].map((k) => Number(text[k] ?? '0'))
      if (v.some((x) => !Number.isFinite(x))) return setError('Enter numbers for vecxz.')
      return run(runOp('assign.localAxes', { elements: sel.elements, vecxz: v as [number, number, number] }))
    }
    if (kind === 'mesh') {
      const size = num('size', 'length')
      if (mesh.mode === 'size' && size === null) return setError('Enter a positive element size.')
      return run(runOp('edit.mesh', { elements: sel.elements, options: { ...mesh, n: Math.round(Number(text.n)), size: size ?? 0 } }))
    }
    const pattern = Number(patternId)
    if (kind === 'nodalLoad') {
      const values = dofLabels.map((l, i) => num(l, i < ndm ? 'force' : 'moment'))
      if (values.some((v) => v === null)) return setError('Enter numbers for the load.')
      return run(runOp('assign.nodalLoad', { pattern, nodes: sel.nodes, values: values as number[] }))
    }
    const w = { wy: num('wy', 'forcePerLength'), wz: num('wz', 'forcePerLength'), wx: num('wx', 'forcePerLength') }
    if (w.wy === null || w.wz === null || w.wx === null) return setError('Enter numbers for the load.')
    run(runOp('assign.memberLoad', { pattern, elements: sel.elements, w: w as { wy: number; wz: number; wx: number } }))
  }

  const isLoad = kind === 'nodalLoad' || kind === 'memberLoad'
  return (
    <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); apply() }}>
      {storyMode && (
        <ToggleGroup variant="outline" size="sm" className="w-full" value={[copyTo]} onValueChange={(v) => v[0] && setCopyTo(v[0] as 'offset' | 'stories')}>
          <ToggleGroupItem value="offset" className="h-7 flex-1 text-xs">By offset</ToggleGroupItem><ToggleGroupItem value="stories" className="h-7 flex-1 text-xs">To stories</ToggleGroupItem>
        </ToggleGroup>
      )}
      {(kind === 'move' || (kind === 'copy' && copyTo === 'offset')) && axes.map((a) => field(`d${a}`, `Δ${a}`, 'length'))}
      {kind === 'copy' && copyTo === 'offset' && field('count', 'Copies', null)}
      {kind === 'copy' && copyTo === 'stories' && (() => {
        const elev = levelElevations(s.levels), targets = s.levels.map((_, j) => j).filter((j) => j !== from)
        const z = (v: number) => `${Number(units.toDisplay('length', v).toPrecision(6))}${units.active ? ` ${units.symbol('length')}` : ''}`
        return (
          <div className="grid gap-1.5 text-xs">
            <div className="flex items-center gap-1">
              <span className="flex-1 text-muted-foreground">{from === null ? 'The selection\'s top is not on a level.' : `From ${s.levels[from].label}; each copy keeps its place in its story.`}</span>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setStories(new Set(targets.filter((j) => from === null || j > from)))}>Above</Button>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setStories(new Set(targets))}>All</Button>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => setStories(new Set())}>None</Button>
            </div>
            <div className="max-h-56 overflow-y-auto rounded-sm border">
              {s.levels.map((l, j) => ({ l, j })).reverse().map(({ l, j }) => (
                <label key={l.id} className={`flex items-center gap-2 px-2 py-1 ${j === from ? 'text-muted-foreground' : 'hover:bg-accent'}`}>
                  <Checkbox checked={j === from || stories.has(j)} disabled={j === from} onCheckedChange={(c) => { const n = new Set(stories); if (c) n.add(j); else n.delete(j); setStories(n) }} />
                  <span className="flex-1">{l.label}{j === from ? ' (selection)' : ''}</span>
                  <span className="text-muted-foreground tabular-nums">{z(elev[j])}</span>
                </label>
              ))}
            </div>
          </div>
        )
      })()}
      {kind === 'mirror' && (
        <>
          <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
            <span>Plane</span>
            <Select items={axes.map((a, i) => ({ value: String(i), label: `${a} = constant` }))} value={text.axis} onValueChange={(v) => v && setText({ ...text, axis: v })}>
              <SelectTrigger size="sm" className="h-7 w-full text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{axes.map((a, i) => <SelectItem key={a} value={String(i)}>{a} = constant</SelectItem>)}</SelectContent>
            </Select>
          </label>
          {field('c', 'At', 'length')}
        </>
      )}
      {kind === 'divide' && field('n', 'Parts', null)}
      {(kind === 'soil' || kind === 'nodeSpring') && (() => {
        const dir = springDir
        return (
          <>
            {kind === 'soil' && (
              <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
                <span>On</span>
                <ToggleGroup variant="outline" size="sm" className="w-full" value={[soilKind]} onValueChange={(v) => v[0] && setSoilKind(v[0] as 'area' | 'line')}>
                  <ToggleGroupItem value="area" className="h-7 flex-1 text-xs">Areas, shells</ToggleGroupItem><ToggleGroupItem value="line" className="h-7 flex-1 text-xs">Members</ToggleGroupItem>
                </ToggleGroup>
              </label>
            )}
            {kind === 'soil' && (
              <label className="flex items-start gap-2 text-xs">
                <Checkbox className="mt-0.5" checked={soilOff} onCheckedChange={(c) => setSoilOff(!!c)} />
                <span>Remove their soil springs</span>
              </label>
            )}
            {!soilOff && <>
              {field('k', kind === 'nodeSpring' ? 'k' : soilKind === 'area' ? 'ks' : 'k / length', kind === 'nodeSpring' ? 'forcePerLength' : soilKind === 'area' ? 'subgradeModulus' : 'lineStiffness')}
              <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
                <span>Along</span>
                <Select items={dirs} value={dir} onValueChange={(v) => v && setSoilDir(v)}>
                  <SelectTrigger size="sm" className="h-7 w-full text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>{dirs.map((d) => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}</SelectContent>
                </Select>
              </label>
              <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
                <span>Acts in</span>
                <ToggleGroup variant="outline" size="sm" className="w-full" value={[soilBehavior]} onValueChange={(v) => v[0] && setSoilBehavior(v[0] as 'linear' | 'compression')}>
                  <ToggleGroupItem value="compression" className="h-7 flex-1 text-xs">Compression only</ToggleGroupItem><ToggleGroupItem value="linear" className="h-7 flex-1 text-xs">Both ways</ToggleGroupItem>
                </ToggleGroup>
              </label>
              {kind === 'soil' && dir === 'normal' && (
                <label className="flex items-start gap-2 text-xs">
                  <Checkbox className="mt-0.5" checked={soilFront} onCheckedChange={(c) => setSoilFront(!!c)} />
                  <span>Soil on the front face (default: behind the back face, below a slab drawn counter-clockwise from above)</span>
                </label>
              )}
            </>}
          </>
        )
      })()}
      {kind === 'frameMesh' && (
        <>
          <label className="flex items-start gap-2 text-xs">
            <Checkbox className="mt-0.5" checked={frameOff} onCheckedChange={(c) => setFrameOff(!!c)} />
            <span>Turn auto mesh off</span>
          </label>
          {!frameOff && <>
            <label className="flex items-start gap-2 text-xs">
              <Checkbox className="mt-0.5" checked={frameJoints} onCheckedChange={(c) => setFrameJoints(!!c)} />
              <span>At intersections: a node where another auto-meshed member crosses, and at nodes lying on the member</span>
            </label>
            {field('max', 'Max length', 'length')}
          </>}
        </>
      )}
      {kind === 'releases' && (ndm === 3 ? (['z', 'y'] as const) : (['z'] as const)).map((ax) => (
        <label key={ax} className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
          <span>{ndm === 3 ? `About ${ax}` : 'Release'}</span>
          <ToggleGroup variant="outline" size="sm" className="w-full" value={[String(release[ax])]} onValueChange={(v) => v[0] && setRelease({ ...release, [ax]: Number(v[0]) })}>
            {['None', 'End i', 'End j', 'Both'].map((l, c) => <ToggleGroupItem key={l} value={String(c)} className="h-7 flex-1 text-xs">{l}</ToggleGroupItem>)}
          </ToggleGroup>
        </label>
      ))}
      {kind === 'offsets' && (
        <>
          <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
            <span>Offsets</span>
            <ToggleGroup variant="outline" size="sm" className="w-full" value={[offsetMode]} onValueChange={(v) => v[0] && setOffsetMode(v[0] as ParamsOf<'assign.offsets'>['mode'])}>
              <ToggleGroupItem value="auto" className="h-7 flex-1 text-xs">From joints</ToggleGroupItem><ToggleGroupItem value="length" className="h-7 flex-1 text-xs">Lengths</ToggleGroupItem><ToggleGroupItem value="none" className="h-7 flex-1 text-xs">None</ToggleGroupItem>
            </ToggleGroup>
          </label>
          {offsetMode === 'auto' && field('factor', 'Factor', null)}
          {offsetMode === 'length' && <>{field('lengthI', 'End i', 'length')}{field('lengthJ', 'End j', 'length')}</>}
        </>
      )}
      {kind === 'localAxes' && (
        <>
          <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
            <span>Set by</span>
            <ToggleGroup variant="outline" size="sm" className="w-full" value={[axesMode]} onValueChange={(v) => v[0] && setAxesMode(v[0] as 'angle' | 'vecxz')}>
              <ToggleGroupItem value="angle" className="h-7 flex-1 text-xs">Angle</ToggleGroupItem><ToggleGroupItem value="vecxz" className="h-7 flex-1 text-xs">vecxz</ToggleGroupItem>
            </ToggleGroup>
          </label>
          {axesMode === 'angle' ? field('angle', 'Angle (°)', null) : <>{field('vx', 'vecxz X', null)}{field('vy', 'vecxz Y', null)}{field('vz', 'vecxz Z', null)}</>}
        </>
      )}
      {kind === 'mesh' && (
        <>
          <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
            <span>Mesh</span>
            <ToggleGroup variant="outline" size="sm" className="w-full" value={[mesh.mode]} onValueChange={(v) => v[0] && setMesh({ ...mesh, mode: v[0] as MeshOptions['mode'] })}>
              <ToggleGroupItem value="divide" className="h-7 flex-1 text-xs">n × n</ToggleGroupItem><ToggleGroupItem value="size" className="h-7 flex-1 text-xs">Target size</ToggleGroupItem>
            </ToggleGroup>
          </label>
          {mesh.mode === 'divide' ? field('n', 'Divisions', null) : field('size', 'Max size', 'length')}
          <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
            <span>Elements</span>
            <ToggleGroup variant="outline" size="sm" className="w-full" value={[mesh.shape]} onValueChange={(v) => v[0] && setMesh({ ...mesh, shape: v[0] as MeshOptions['shape'] })}>
              <ToggleGroupItem value="quad" className="h-7 flex-1 text-xs">Quads (MITC4)</ToggleGroupItem><ToggleGroupItem value="tri" className="h-7 flex-1 text-xs">Triangles</ToggleGroupItem>
            </ToggleGroup>
          </label>
          {mesh.shape === 'tri' && (
            <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
              <span>Triangle</span>
              <ToggleGroup variant="outline" size="sm" className="w-full" value={[mesh.triElement ?? 'ASDShellT3']} onValueChange={(v) => v[0] && setMesh({ ...mesh, triElement: v[0] as TriElement })}>
                <ToggleGroupItem value="ASDShellT3" className="h-7 flex-1 text-xs">ASDShellT3</ToggleGroupItem><ToggleGroupItem value="ShellDKGT" className="h-7 flex-1 text-xs">ShellDKGT (thin)</ToggleGroupItem>
              </ToggleGroup>
            </label>
          )}
          <label className="flex items-start gap-2 text-xs">
            <Checkbox className="mt-0.5" checked={mesh.connect} onCheckedChange={(c) => setMesh({ ...mesh, connect: !!c })} />
            <span>Connect to elements meeting the shells: a node wherever a node lies on them or a member crosses or lies in them, and those members split there.</span>
          </label>
        </>
      )}
      {isLoad && (
        <label className="grid grid-cols-[4rem_1fr] items-center gap-2 text-xs">
          <span>Pattern</span>
          <Select items={patterns} value={patternId} onValueChange={(v) => setPatternId(v ?? '')}>
            <SelectTrigger size="sm" className="h-7 w-full text-xs"><SelectValue placeholder={patterns.length ? 'Load pattern' : 'No Plain load patterns yet'} /></SelectTrigger>
            <SelectContent>{patterns.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
        </label>
      )}
      {kind === 'nodalLoad' && dofLabels.map((l, i) => field(l, l, i < ndm ? 'force' : 'moment'))}
      {kind === 'memberLoad' && (ndm === 3 ? ['wy', 'wz', 'wx'] : ['wy', 'wx']).map((k) => field(k, k, 'forcePerLength'))}
      {error && <p className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>Cancel</Button>
        <Button type="submit" size="sm">Apply</Button>
      </DialogFooter>
    </form>
  )
}

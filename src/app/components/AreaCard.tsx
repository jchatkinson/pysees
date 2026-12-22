import { useState } from 'react'
import type { ElementEntity, Model } from '@/app/types/model'
import { areaArgs, areaLoops, areaOf, levelPolygon, triElementOf, type AreaArgs, type MeshMethod, type TriElement } from '@/app/lib/areas'
import { withAutoMesh } from '@/app/lib/autoMesh'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { mergeTolerance } from '@/app/lib/editor/draw'
import { sectionName } from '@/app/lib/editor/properties'
import { fmt } from '@/app/lib/studWallForm'
import { useUnits } from '@/app/lib/units/useUnits'
import type { UnitContext } from '@/app/lib/units/units'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { Button } from '@/app/components/ui/button'
import { Input } from '@/app/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'

const METHODS: { value: MeshMethod; label: string }[] = [
  { value: 'auto', label: 'Auto (grid where aligned)' }, { value: 'grid', label: 'Grid (aligned quads)' }, { value: 'free', label: 'Free (triangles)' },
]

const ANALYSIS = [{ value: 'shells', label: 'Shells' }, { value: 'diaphragm', label: 'Diaphragm and mass only' }]

const PATHS = [{ value: 'one', label: 'One way (along the span)' }, { value: 'two', label: 'Two way (nearest support)' }]

const TRIS: { value: TriElement; label: string }[] = [{ value: 'ASDShellT3', label: 'ASDShellT3 (thin or thick)' }, { value: 'ShellDKGT', label: 'ShellDKGT (thin only)' }]

const Row = ({ k, v }: { k: string; v: string }) => <><span className="text-muted-foreground">{k}</span><span className="tabular-nums">{v}</span></>

/** A pattern's pressure on exactly this area (the first `Shell pressure` load listing only it), or undefined. */
const areaPressure = (model: Model, pattern: number, id: number) => {
  const c = model.patterns.get(pattern)?.children.find((ch) => ch.kind === 'eleLoad' && typeof ch.args.pressure === 'number' && JSON.stringify(ch.args.eleTags) === JSON.stringify([id]))
  return c ? Number(c.args.pressure) : undefined
}

function initialText(model: Model, e: ElementEntity, u: UnitContext): Record<string, string> {
  const a = areaArgs(e.args)
  return {
    label: a.label ?? '', secTag: String(a.secTag), meshSize: fmt(u.toDisplay('length', a.meshSize)), meshAngle: String(a.meshAngle ?? 0), shellType: a.shellType ?? 'quad', meshMethod: a.meshMethod ?? 'grid', triElement: triElementOf(a),
    analysis: a.diaphragmOnly ? 'diaphragm' : 'shells', path: a.twoWay ? 'two' : 'one', spanAngle: String(a.spanAngle ?? 0), diaphragm: a.diaphragm ?? (a.diaphragmOnly ? 'D1' : ''),
    ...Object.fromEntries([...model.patterns.values()].filter((p) => p.patternType === 'Plain').map((p) => { const v = areaPressure(model, p.id, e.id); return [`p${p.id}`, v === undefined ? '' : fmt(u.toDisplay('stress', v))] })),
  }
}

/** An area object: its section, mesh and pressure per pattern, with what it meshes into when the model runs. */
export function AreaCard({ element }: { element: ElementEntity }) {
  const u = useUnits()
  const model = useAppStore((s) => s.model)
  const loads = [...model.patterns.keys()].map((p) => areaPressure(model, p, element.id))
  return <AreaEditor key={`${element.id}|${u.symbol('length')}|${u.symbol('force')}|${JSON.stringify(element)}|${JSON.stringify(loads)}`} element={element} />
}

function AreaEditor({ element }: { element: ElementEntity }) {
  const u = useUnits()
  const model = useAppStore((s) => s.model)
  const [text, setText] = useState(() => initialText(model, element, u))
  const set = (patch: Record<string, string>) => setText({ ...text, ...patch })
  const plates = [...model.sections.values()].filter((s) => s.secType === 'ElasticMembranePlateSection')
  const patterns = [...model.patterns.values()].filter((p) => p.patternType === 'Plain')
  const loops = areaLoops(element)
  const mesh = withAutoMesh(model), analysis = withAnalysisModel(model)
  const level = !!levelPolygon(model, element, mergeTolerance(model) * 10), plain = text.analysis === 'diaphragm'
  const pieces = mesh.pieces.get(element.id) ?? []
  const problems = analysis.problems.filter((p) => new RegExp(`\\bArea ${element.id}\\b`).test(p.message))

  const errors: string[] = []
  const meshSize = u.parse('length', text.meshSize), angle = Number(text.meshAngle), span = Number(text.spanAngle)
  if (!(meshSize && meshSize > 0)) errors.push('Mesh size must be positive.')
  if (!Number.isFinite(angle)) errors.push('Mesh angle must be a number (degrees).')
  if (!Number.isFinite(span)) errors.push('Span direction must be a number (degrees).')
  const pressures: Record<number, number | undefined> = {}
  for (const p of patterns) {
    const t = text[`p${p.id}`]?.trim()
    if (!t) { pressures[p.id] = undefined; continue }
    const v = u.parse('stress', t)
    if (v === null) errors.push(`Pattern ${p.name ?? p.id}: pressure is not a number.`)
    else pressures[p.id] = v
  }
  const apply = () => {
    if (errors.length) return
    const args: Partial<Omit<AreaArgs, 'openings'>> = { secTag: Number(text.secTag), meshSize: meshSize!, meshAngle: angle || undefined, shellType: text.shellType as 'quad' | 'tri', meshMethod: text.meshMethod === 'grid' ? undefined : text.meshMethod as MeshMethod, triElement: text.triElement === 'ASDShellT3' ? undefined : text.triElement as TriElement, label: text.label.trim() || undefined,
      diaphragmOnly: plain || undefined, twoWay: (plain && text.path === 'two') || undefined, spanAngle: (plain && text.path === 'one' && span) || undefined, diaphragm: text.diaphragm.trim() || undefined }
    runOp('area.update', { id: element.id, args, pressures })
  }
  const shellCount = pieces.map((id) => mesh.model.elements.get(id)?.eleType)
  const springs = [...analysis.model.elements.values()].filter((x) => x.args.springOf === element.id).length
  return (
    <div className="grid gap-3 text-xs">
      <div className="font-medium">Area {element.id}{text.label ? ` · ${text.label}` : ''}</div>
      <div className="grid grid-cols-[7rem_1fr] items-center gap-x-2 gap-y-1">
        <span>Label</span><Input className="h-6 text-xs" value={text.label} onChange={(e) => set({ label: e.target.value })} />
        <span>Section</span>
        <Select items={plates.map((p) => ({ value: String(p.id), label: sectionName(model, p.id) }))} value={text.secTag} onValueChange={(v) => v && set({ secTag: v })}>
          <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{plates.map((p) => <SelectItem key={p.id} value={String(p.id)}>{sectionName(model, p.id)}</SelectItem>)}</SelectContent>
        </Select>
        {(level || plain) && <>
          <span>Analysis</span>
          <Select items={ANALYSIS} value={text.analysis} onValueChange={(v) => v && set({ analysis: v })}>
            <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{ANALYSIS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <span>Rigid diaphragm</span><Input className="h-6 text-xs" placeholder={plain ? 'D1' : 'None'} value={text.diaphragm} onChange={(e) => set({ diaphragm: e.target.value })} />
        </>}
        {plain && <>
          <span>Loads go</span>
          <Select items={PATHS} value={text.path} onValueChange={(v) => v && set({ path: v })}>
            <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{PATHS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
        </>}
        {plain && text.path === 'one' && <><span>Span (° from X)</span><Input className="h-6 text-xs" value={text.spanAngle} onChange={(e) => set({ spanAngle: e.target.value })} /></>}
        <span>{plain ? 'Beam pieces' : 'Mesh size'}{u.active ? ` (${u.symbol('length')})` : ''}</span><Input className="h-6 text-xs" value={text.meshSize} onChange={(e) => set({ meshSize: e.target.value })} />
        {!plain && <>
        <span>Mesh method</span>
        <Select items={METHODS} value={text.meshMethod} onValueChange={(v) => v && set({ meshMethod: v })}>
          <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
        </Select>
        <span>Mesh angle (°)</span><Input className="h-6 text-xs" value={text.meshAngle} onChange={(e) => set({ meshAngle: e.target.value })} />
        <span>Shells</span>
        <Select items={[{ value: 'quad', label: 'Quads where they fit' }, { value: 'tri', label: 'Triangles only' }]} value={text.shellType} onValueChange={(v) => v && set({ shellType: v })}>
          <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="quad">Quads where they fit</SelectItem><SelectItem value="tri">Triangles only</SelectItem></SelectContent>
        </Select>
        <span>Triangles</span>
        <Select items={TRIS} value={text.triElement} onValueChange={(v) => v && set({ triElement: v })}>
          <SelectTrigger size="sm" className="h-6 w-full text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{TRIS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
        </Select>
        </>}
      </div>
      {patterns.length > 0 && (
        <div className="grid gap-1">
          <div className="font-medium">Pressure along the area's normal{u.active ? ` (${u.symbol('stress')})` : ''}</div>
          <div className="grid grid-cols-[7rem_1fr] items-center gap-x-2 gap-y-1">
            {patterns.map((p) => [<span key={`k${p.id}`} className="truncate">{p.name ?? `Pattern ${p.id}`}</span>, <Input key={`v${p.id}`} className="h-6 text-xs" value={text[`p${p.id}`] ?? ''} onChange={(e) => set({ [`p${p.id}`]: e.target.value })} />])}
          </div>
        </div>
      )}
      {errors.map((m) => <p key={m} className="text-destructive">{m}</p>)}
      <Button size="sm" disabled={errors.length > 0} onClick={apply}>Apply</Button>
      <div className="grid grid-cols-[7rem_1fr] gap-x-2 gap-y-0.5">
        <Row k="Area" v={`${fmt(u.toDisplay('area', areaOf(model, element)))}${u.active ? ` ${u.symbol('area')}` : ''}`} />
        <Row k="Corners" v={String(loops[0].length)} />
        <Row k="Openings" v={String(loops.length - 1)} />
        <Row k="Analysis mesh" v={pieces.length ? `${shellCount.filter((t) => t === 'ShellMITC4').length} quads, ${shellCount.filter((t) => t !== 'ShellMITC4').length} triangles${springs ? `, ${springs} soil springs` : ''}` : '—'} />
      </div>
      {problems.map((p) => <p key={p.message} className={p.severity === 'error' ? 'text-destructive' : 'text-amber-700'}>{p.message}</p>)}
      {loops.length > 1 && <Button size="sm" variant="outline" onClick={() => runOp('area.clearOpenings', { id: element.id })}>Remove openings</Button>}
      {plain && <p className="text-[11px] text-muted-foreground">No shells: a rigid diaphragm over the walls and members the floor rests on, together with other floors of the same diaphragm name at this level. The section gives its mass and self-weight. Pressure and self-weight go to those walls and beams: one way along the span by tributary width, or two way, each bit of floor to the nearest one (45° triangles and trapezoids on a rectangular bay). Columns take load only through beams. The beams are divided at the length above so they bend under it.</p>}
      {!plain && <p className="text-[11px] text-muted-foreground">Cut an opening with the Area tool's "Opening" shape. The mesh is made again each time the model runs, so editing the outline, the size or what meets the area needs no re-meshing. Grid meshes along the plane's axes (turned by the mesh angle); free meshes triangles at the size in any direction (skew edges, round openings), ignoring the shell type; auto picks grid when every edge is along the axes. Areas in one plane mesh together, by the first one's method. ASDShellT3 triangles include transverse shear, as the MITC4 quads do, so they suit thin and thick plates; ShellDKGT leaves it out (thin plates only).</p>}
    </div>
  )
}

import { rayleighDamping } from '@/app/lib/rayleighDamping'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { GroundMotionInput } from '@/app/components/GroundMotionInput'
import { Button } from '@/app/components/ui/button'
import { LoadsTable } from '@/app/components/LoadsTable'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { ScrollArea } from '@/app/components/ui/scroll-area'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/app/components/ui/tooltip'
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '@/app/components/ui/combobox'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import type { ModelDeletableKind, ModelWrite } from '@/app/lib/modelWrite'
import {
  commandPreviewLine, fnForModelEntity, getAvailableSchemas, getCommandDocUrl, getPatternChildSchemas,
  getSchemaForFn, initialValues, modelEntityToValues, validateSchemaResult,
} from '@/app/lib/commandSchemas'
import type { CommandSchema, SchemaResult } from '@/app/lib/commandSchemas'
import type { SchemaContext } from '@/app/types/schema'
import { SchemaFormField } from '@/app/components/SchemaFormField'
import type { LoadAssignment, Model } from '@/app/types/model'
import type { AnalysisCommand } from '@/app/types/analysisCommands'
import { ANALYSIS_BLOCKS, blockAsSchema } from '@/app/lib/analysisBlocks'
import { useHotkeyRegistry } from '@/app/lib/hotkeys'
import { SelectionPanel } from '@/app/components/SelectionPanel'
import { MemberSectionCard } from '@/app/components/MemberSectionCard'
import { AnchorageCard, DiaphragmCard, StudWallCard } from '@/app/components/StudWallCard'
import { FloorCard } from '@/app/components/FloorCard'
import { isJoistFloor } from '@/app/lib/floors'
import { isArea } from '@/app/lib/areas'
import { AreaCard } from '@/app/components/AreaCard'
import { AssignmentsPanel } from '@/app/components/AssignmentsPanel'
import { isDiaphragm } from '@/app/lib/diaphragms'
import { isStudWall } from '@/app/lib/studWalls'
import type { ElementEntity, MaterialEntity } from '@/app/types/model'
import { CircleHelp } from 'lucide-react'
import { MaterialUsageField } from '@/app/components/MaterialUsageField'
import { ShellModifiersField } from '@/app/components/ShellModifiersField'
import { ZeroLengthFrictionField } from '@/app/components/ZeroLengthFrictionField'

function getModelEntity(model: Model, kind: string, id: number): unknown {
  switch (kind) {
    case 'node': return model.nodes.get(id)
    case 'mass': return model.masses.get(id)
    case 'material': return model.materials.get(id)
    case 'section': return model.sections.get(id)
    case 'geomTransf': return model.geomTransfs.get(id)
    case 'beamIntegration': return model.beamIntegrations.get(id)
    case 'element': return model.elements.get(id)
    case 'fix': return model.fixes.get(id)
    case 'mpConstraint': return model.mpConstraints.get(id)
    case 'region': return model.regions.get(id)
    case 'timeSeries': return model.timeSeries.get(id)
    case 'pattern': return model.patterns.get(id)
    case 'misc': return model.misc.get(id)
    default: return undefined
  }
}

function matchesSchema(schema: CommandSchema, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return `${schema.label} ${schema.fn} ${schema.cmd}`.toLowerCase().includes(q)
}

interface FormApi { values: Record<string, unknown>; setValue: (key: string, value: unknown) => void }

/** Form-only key carrying a pattern's display name; stripped before the schema builds the entity. */
const NAME_KEY = '__name'

export function CommandFormBody({
  schema,
  ctx,
  actionLabel,
  initial,
  submitValues,
  onCancel,
  onDelete,
  onValuesChange,
  previewAction,
  lead,
  extra,
}: {
  schema: CommandSchema
  ctx: SchemaContext
  actionLabel: string
  initial: Record<string, unknown>
  submitValues: (values: Record<string, unknown>) => string | null
  onCancel?: () => void
  onDelete?: () => void
  onValuesChange?: (values: Record<string, unknown>) => void
  previewAction?: { onClick: () => void; disabled?: boolean }
  /** Rendered at the start / end of the scrolling form, above the action buttons. Receive the live form values. */
  lead?: (form: FormApi) => ReactNode
  extra?: (form: FormApi) => ReactNode
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => initial)
  const [error, setError] = useState<string | null>(null)
  const damping = schema.fn === 'run-earthquake-analysis' ? rayleighDamping(values) : null
  const setValue = (key: string, value: unknown) => setValues((prev) => ({ ...prev, [key]: value }))

  useEffect(() => {
    onValuesChange?.(values)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values])

  return (
    <>
      <ScrollArea className="flex-1 min-h-0">
        <div className="p-3 grid gap-3">
          {lead?.({ values, setValue })}
          {schema.fn === 'timeSeries' && values.type === 'Path' && <GroundMotionInput values={values} setValues={(patch) => setValues((prev) => ({ ...prev, ...patch }))} />}
          {schema.args.map((arg, idx) => (
            <SchemaFormField
              key={`arg-${arg.kind === 'flag' ? arg.flag : arg.name}-${idx}`}
              arg={arg}
              values={values}
              setValue={setValue}
              ctx={ctx}
            />
          ))}
          {schema.optional.map((arg, idx) => (
            <SchemaFormField
              key={`opt-${arg.kind === 'flag' ? arg.flag : arg.name}-${idx}`}
              arg={arg}
              values={values}
              setValue={setValue}
              ctx={ctx}
            />
          ))}
          {damping && ['Anchor periods', 'Modal periods'].includes(String(values.dampingMode)) && (
            <p className="text-xs text-muted-foreground" role="status">
              {damping.error ?? (damping.modalAnchors ? `T${damping.modalAnchors.mode1} and T${damping.modalAnchors.mode2} will be solved from the model at the start of this earthquake; damping ${(damping.modalAnchors.ratio * 100).toPrecision(3)}% at both anchors.` : `ω₁ = ${damping.omega1!.toPrecision(5)} rad/s · ω₂ = ${damping.omega2!.toPrecision(5)} rad/s. αM = ${damping.alphaM.toPrecision(5)} 1/s · ${damping.stiffness === 'committed' ? `βKcomm = ${damping.betaKComm.toPrecision(5)}` : `βK = ${damping.betaK.toPrecision(5)}`} s.`)}
            </p>
          )}
          {extra?.({ values, setValue })}
        </div>
      </ScrollArea>
      <div className="border-t p-3 grid gap-2 shrink-0">
        {error && <p className="text-[11px] text-destructive">{error}</p>}
        <div className="flex gap-2">
          {onDelete && (
            <Button variant="destructive" size="sm" onClick={onDelete}>
              Delete
            </Button>
          )}
          {previewAction && (
            <Button variant="outline" size="sm" className="flex-1" onClick={previewAction.onClick} disabled={previewAction.disabled}>
              Preview
            </Button>
          )}
          <Button variant="outline" size="sm" className="flex-1" onClick={() => { setValues(initial); setError(null) }}>
            Reset
          </Button>
          {onCancel && (
            <Button variant="ghost" size="sm" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          )}
          <Button
            size="sm"
            className={onCancel ? '' : 'flex-1'}
            onClick={() => {
              const validation = damping?.error ?? submitValues(values)
              setError(validation)
              if (!validation) setValues(initial)
            }}
          >
            {actionLabel}
          </Button>
        </div>
      </div>
    </>
  )
}

/** Form values for an existing pattern child (inverse of the child schema's `create`). */
function childToValues(c: { kind: string; args: Record<string, unknown> }): Record<string, unknown> {
  return c.kind === 'load' ? { nodeId: [c.args.nodeTag], values: c.args.values } : { ...c.args }
}

/** Small nested-children editor for Load Patterns (Fiber Sections have their own dedicated Section Editor). */
function ChildrenEditor({
  ctx,
  childSchemas,
  children,
  childLabel,
  onAdd,
  onRemove,
}: {
  ctx: SchemaContext
  childSchemas: CommandSchema[]
  children: { kind: string; args: Record<string, unknown>; summary: string }[]
  childLabel: string
  /** `index` is set when saving an edit to an existing child, undefined when adding. */
  onAdd: (schema: CommandSchema, values: Record<string, unknown>, index?: number) => string | null
  onRemove: (index: number) => void
}) {
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<number | null>(null)
  const [selectedCmd, setSelectedCmd] = useState<string>(childSchemas[0]?.cmd ?? '')
  const schema = childSchemas.find((s) => s.cmd === selectedCmd) ?? null
  const shown = children.map((c, index) => ({ c, index })).filter(({ c }) => childSchemas.some((s) => s.fn === c.kind))

  return (
    <div className="border-t pt-3 grid gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-muted-foreground">{childLabel} ({shown.length})</span>
        {!adding && editing === null && (
          <Button variant="outline" size="sm" className="h-6 px-2 text-[10px]" onClick={() => setAdding(true)}>
            + Add
          </Button>
        )}
      </div>
      {shown.map(({ c, index: i }) => editing === i ? (
        <div key={i} className="rounded border">
          <div className="px-2 py-1.5 border-b text-[11px] text-muted-foreground">Edit {childSchemas.find((s) => s.fn === c.kind)?.label ?? c.kind}</div>
          <CommandFormBody
            schema={childSchemas.find((s) => s.fn === c.kind)!}
            ctx={ctx}
            actionLabel="Save"
            initial={childToValues(c)}
            onCancel={() => setEditing(null)}
            submitValues={(values) => {
              const err = onAdd(childSchemas.find((s) => s.fn === c.kind)!, values, i)
              if (!err) setEditing(null)
              return err
            }}
          />
        </div>
      ) : (
        <div key={i} className="flex items-center justify-between gap-2 rounded border px-2 py-1 text-[10px] font-mono hover:bg-accent/50">
          <button className="truncate text-left flex-1 min-w-0" title="Click to edit" disabled={adding} onClick={() => setEditing(i)}>{c.summary}</button>
          <Tooltip>
            <TooltipTrigger
              render={
                <button className="text-destructive shrink-0" onClick={() => onRemove(i)} aria-label="Remove">×</button>
              }
            />
            <TooltipContent>Remove</TooltipContent>
          </Tooltip>
        </div>
      ))}
      {adding && schema && (
        <div className="rounded border">
          <div className="p-2 border-b">
            <select
              className="w-full text-xs bg-transparent"
              value={selectedCmd}
              onChange={(e) => setSelectedCmd(e.target.value)}
            >
              {childSchemas.map((s) => <option key={s.cmd} value={s.cmd}>{s.label}</option>)}
            </select>
          </div>
          <CommandFormBody
            key={selectedCmd}
            schema={schema}
            ctx={ctx}
              actionLabel="Add"
            initial={initialValues(schema, ctx)}
            onCancel={() => setAdding(false)}
            submitValues={(values) => {
              const err = onAdd(schema, values)
              if (!err) setAdding(false)
              return err
            }}
          />
        </div>
      )}
    </div>
  )
}

export function CommandForm() {
  const activePanel = useAppStore((s) => s.activePanel)
  const model = useAppStore((s) => s.model)
  const analysisHistory = useAppStore((s) => s.analysisHistory)
  const selectedModelEntity = useAppStore((s) => s.selectedModelEntity)
  const selectedNodeIds = useAppStore((s) => s.selectedNodeIds)
  const selectedElementIds = useAppStore((s) => s.selectedElementIds)
  const nodePickMode = useAppStore((s) => s.nodePickMode)
  const clearSceneSelection = useAppStore((s) => s.clearSceneSelection)
  const setSelectedModelEntity = useAppStore((s) => s.setSelectedModelEntity)
  const selectedAnalysisIndex = useAppStore((s) => s.selectedAnalysisIndex)
  const setSelectedAnalysisIndex = useAppStore((s) => s.setSelectedAnalysisIndex)
  const analysisInsertionIndex = useAppStore((s) => s.analysisInsertionIndex)
  const writeModelEntity = (write: ModelWrite) => { runOp('entity.write', { writes: [write] }) }
  const previewDeleteModelEntity = useAppStore((s) => s.previewDeleteModelEntity)
  const deleteModelEntity = (kind: ModelDeletableKind, id: number) => { runOp('entity.delete', { kind, id }) }
  const removeModelEntityChild = (parent: 'section' | 'pattern', parentId: number, index: number) => { runOp('entity.removeChild', { parent, parentId, index }) }
  const insertAnalysisCommandAt = (command: AnalysisCommand, at: number | null) => { runOp('analysis.insert', { command, at }) }
  const updateAnalysisCommandAt = (index: number, command: AnalysisCommand) => { runOp('analysis.update', { index, command }) }
  const deleteAnalysisCommandAt = (index: number) => { runOp('analysis.delete', { index }) }
  const setMaterialPreviewInputMaterial = useAppStore((s) => s.setMaterialPreviewInputMaterial)
  const setMaterialPreviewPanelOpen = useAppStore((s) => s.setMaterialPreviewPanelOpen)
  const openSectionDialog = useAppStore((s) => s.openSectionDialog)
  const setSectionPreviewId = useAppStore((s) => s.setSectionPreviewId)

  const ctx = useMemo<SchemaContext>(() => ({ ndm: model.config?.ndm ?? 3, ndf: model.config?.ndf ?? 6 }), [model.config?.ndm, model.config?.ndf])
  const [query, setQuery] = useState('')
  const [selectedCmd, setSelectedCmd] = useState<string>('')
  const [activeFormValues, setActiveFormValues] = useState<Record<string, unknown>>({})
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [pendingModelDelete, setPendingModelDelete] = useState<{ kind: string; id: number } | null>(null)
  const [pendingAnalysisDeleteIndex, setPendingAnalysisDeleteIndex] = useState<number | null>(null)

  const isModelPanel = activePanel === 'model'
  const selectedAnalysisCommand: AnalysisCommand | null = selectedAnalysisIndex !== null ? analysisHistory.commands[selectedAnalysisIndex] ?? null : null

  // ── Add-mode schema list ──────────────────────────────────────────────────
  const addSchemas = useMemo(() => {
    const base = getAvailableSchemas(ctx.ndm).filter((s) => !s.childOnly)
    if (isModelPanel) return base.filter((s) => s.domain === 'model')
    const blockSchemas = ANALYSIS_BLOCKS.map(blockAsSchema)
    return [...base.filter((s) => s.domain !== 'model'), ...blockSchemas]
  }, [ctx.ndm, isModelPanel])

  const filteredSchemas = useMemo(() => addSchemas.filter((s) => matchesSchema(s, query)), [addSchemas, query])
  const selectedAddSchema = filteredSchemas.find((s) => s.cmd === selectedCmd) ?? null

  useHotkeyRegistry([
    {
      id: 'form.escape',
      description: 'Cancel selection or close delete dialog',
      chord: 'escape',
      action: () => {
        if (deleteDialogOpen) { setDeleteDialogOpen(false); setPendingModelDelete(null); setPendingAnalysisDeleteIndex(null); return }
        setSelectedModelEntity(null)
        setSelectedAnalysisIndex(null)
        clearSceneSelection()
      },
    },
  ])

  if (!model.config) {
    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-3 py-2 text-xs font-medium text-muted-foreground border-b shrink-0">Command</div>
        <div className="flex-1 flex items-center justify-center">
          <p className="text-xs text-muted-foreground">Create a model to add commands.</p>
        </div>
      </div>
    )
  }

  // ── MODEL PANEL: several objects selected in the scene ────────────────────
  if (isModelPanel && !selectedModelEntity && nodePickMode === 'none' && selectedNodeIds.length + selectedElementIds.length > 1) return <SelectionPanel />

  // ── MODEL PANEL: editing an existing entity ───────────────────────────────
  if (isModelPanel && selectedModelEntity) {
    const entity = getModelEntity(model, selectedModelEntity.kind, selectedModelEntity.id)
    const fn = entity ? fnForModelEntity(selectedModelEntity.kind as never, entity) : null
    const schema = fn ? getSchemaForFn(fn, ctx.ndm) : null
    const studWall = selectedModelEntity.kind === 'element' && isStudWall((entity as ElementEntity | undefined)?.eleType ?? '')
    const anchorage = selectedModelEntity.kind === 'material' && (entity as MaterialEntity | undefined)?.matType === 'Anchorage'
    const diaphragm = selectedModelEntity.kind === 'element' && isDiaphragm((entity as ElementEntity | undefined)?.eleType ?? '')
    const floor = selectedModelEntity.kind === 'element' && isJoistFloor((entity as ElementEntity | undefined)?.eleType ?? '')
    const area = selectedModelEntity.kind === 'element' && isArea((entity as ElementEntity | undefined)?.eleType ?? '')
    if (entity && (studWall || anchorage || diaphragm || floor || area)) {
      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="border-t p-3 grid gap-3 flex-1 min-h-0 overflow-y-auto content-start">
            {studWall ? <StudWallCard element={entity as ElementEntity} /> : area ? <AreaCard element={entity as ElementEntity} /> : floor ? <FloorCard element={entity as ElementEntity} /> : diaphragm ? <DiaphragmCard element={entity as ElementEntity} /> : <AnchorageCard material={entity as MaterialEntity} />}
            {selectedModelEntity.kind === 'element' && <div className="-mx-3 border-t"><AssignmentsPanel target={{ kind: 'element', id: selectedModelEntity.id }} /></div>}
            <Button variant="destructive" size="sm" onClick={() => { setPendingModelDelete(selectedModelEntity); setDeleteDialogOpen(true) }}>Delete</Button>
          </div>
          <DeleteDialogs
            deleteDialogOpen={deleteDialogOpen} setDeleteDialogOpen={setDeleteDialogOpen}
            pendingModelDelete={pendingModelDelete} setPendingModelDelete={setPendingModelDelete}
            pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex} setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
            previewDeleteModelEntity={previewDeleteModelEntity} deleteModelEntity={deleteModelEntity}
            deleteAnalysisCommandAt={deleteAnalysisCommandAt}
            onModelDeleted={() => setSelectedModelEntity(null)} onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
          />
        </div>
      )
    }
    if (!entity || !schema) {
      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="border-t p-3 grid gap-2">
            <p className="text-[11px] text-muted-foreground">This entity type is not editable yet.</p>
            <Button variant="destructive" size="sm" onClick={() => { setPendingModelDelete(selectedModelEntity); setDeleteDialogOpen(true) }}>Delete</Button>
          </div>
        </div>
      )
    }
    const initial = modelEntityToValues(selectedModelEntity.kind as never, entity, ctx)
    const isFiberSection = selectedModelEntity.kind === 'section' && ((entity as { secType: string }).secType === 'Fiber' || (entity as { secType: string }).secType === 'NDFiber')
    const isPattern = selectedModelEntity.kind === 'pattern'
    const previewLine = commandPreviewLine(schema, initial, ctx, model.nextIds.material)

    if (isFiberSection) {
      const sec = entity as { id: number; children: unknown[] }
      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="border-b px-3 py-2 shrink-0">
            <span className="text-xs font-medium text-muted-foreground">Fiber Section #{sec.id}</span>
          </div>
          <div className="p-3 grid gap-2">
            <p className="text-[11px] text-muted-foreground">{sec.children.length} fiber/patch item{sec.children.length === 1 ? '' : 's'}.</p>
            <Button size="sm" onClick={() => openSectionDialog(sec.id)}>Open Section Editor…</Button>
            {(entity as { secType: string }).secType === 'Fiber' && sec.children.length > 0 && <Button size="sm" variant="outline" onClick={() => setSectionPreviewId(sec.id)}>Preview Response…</Button>}
            <Button variant="destructive" size="sm" onClick={() => { setPendingModelDelete(selectedModelEntity); setDeleteDialogOpen(true) }}>Delete</Button>
          </div>
          <DeleteDialogs
            deleteDialogOpen={deleteDialogOpen} setDeleteDialogOpen={setDeleteDialogOpen}
            pendingModelDelete={pendingModelDelete} setPendingModelDelete={setPendingModelDelete}
            pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex} setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
            previewDeleteModelEntity={previewDeleteModelEntity} deleteModelEntity={deleteModelEntity}
            deleteAnalysisCommandAt={deleteAnalysisCommandAt}
            onModelDeleted={() => setSelectedModelEntity(null)} onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
          />
        </div>
      )
    }

    return (
      <div className="flex flex-col h-full min-h-0 overflow-hidden">
        <div className="border-b px-3 py-2 shrink-0">
          <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <span>Edit {schema.label} #{selectedModelEntity.id}{isPattern && (entity as { name?: string }).name ? ` — ${(entity as { name?: string }).name}` : ''}</span>
            <a href={getCommandDocUrl(schema.fn, initial)} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground">
              <CircleHelp className="size-3.5" />
            </a>
          </div>
          <code className="mt-1.5 block overflow-x-auto whitespace-nowrap rounded bg-muted px-2 py-1 text-[11px] font-mono text-foreground/80">{previewLine}</code>
        </div>
        {selectedModelEntity.kind === 'element' && <MemberSectionCard element={entity as ElementEntity} />}
        {(selectedModelEntity.kind === 'element' || selectedModelEntity.kind === 'node') && <div className="max-h-[40%] shrink-0 overflow-y-auto"><AssignmentsPanel target={{ kind: selectedModelEntity.kind, id: selectedModelEntity.id }} /></div>}
        <CommandFormBody
          key={`model-edit-${selectedModelEntity.kind}-${selectedModelEntity.id}`}
          schema={schema}
          ctx={ctx}
          actionLabel="Save"
          initial={isPattern ? { ...initial, [NAME_KEY]: (entity as { name?: string }).name ?? '' } : initial}
          onCancel={() => setSelectedModelEntity(null)}
          onDelete={() => { setPendingModelDelete(selectedModelEntity); setDeleteDialogOpen(true) }}
          onValuesChange={(values) => {
            setActiveFormValues(values)
            if (schema.fn === 'uniaxialMaterial') setMaterialPreviewInputMaterial({ matType: String(values.matType ?? ''), values })
          }}
          previewAction={schema.fn === 'uniaxialMaterial' ? { onClick: () => setMaterialPreviewPanelOpen(true) } : undefined}
          lead={isPattern ? ({ values, setValue }) => (
            <div className="grid gap-1.5">
              <Label className="text-xs">Name</Label>
              <Input value={String(values[NAME_KEY] ?? '')} placeholder={`Pattern ${selectedModelEntity.id}`} onChange={(e) => setValue(NAME_KEY, e.target.value)} />
            </div>
          ) : schema.fn === 'uniaxialMaterial' ? ({ values, setValue }) => <MaterialUsageField values={values} setValue={setValue} locked /> : undefined}
          extra={schema.fn === 'section' && (entity as { secType?: string } | null)?.secType === 'ElasticMembranePlateSection' ? ({ values, setValue }) => <ShellModifiersField values={values} setValue={setValue} /> : schema.fn === 'element' && (entity as { eleType?: string } | null)?.eleType === 'zeroLength' ? ({ values, setValue }) => <ZeroLengthFrictionField values={values} setValue={setValue} /> : isPattern ? () => (
            <>
              <LoadsTable patternId={selectedModelEntity.id} ndf={ctx.ndf} children={(entity as { children: LoadAssignment[] }).children} />
              <ChildrenEditor
                ctx={ctx}
                childSchemas={getPatternChildSchemas().filter((s) => s.fn !== 'load')}
                childLabel="Other Loads (sp / element)"
                children={(entity as { children: { kind: string; args: Record<string, unknown> }[] }).children.map((c) => ({ ...c, summary: `${c.kind}  ${JSON.stringify(c.args)}` }))}
                onAdd={(childSchema, values, index) => {
                  const result = childSchema.create({ ...values, patternId: selectedModelEntity.id, childIndex: index }, model)
                  if (result.target !== 'model') return 'Internal error.'
                  writeModelEntity(result.write)
                  return null
                }}
                onRemove={(index) => removeModelEntityChild('pattern', selectedModelEntity.id, index)}
              />
            </>
          ) : undefined}
          submitValues={(values) => {
            const { [NAME_KEY]: rawName, ...schemaValues } = values
            const result: SchemaResult = schema.create(schemaValues, model, selectedModelEntity.id)
            if (result.target !== 'model') return 'Internal error: expected a model write.'
            if (isPattern && result.write.kind === 'pattern') {
              const name = String(rawName ?? '').trim()
              if (name && [...model.patterns.values()].some((p) => p.id !== selectedModelEntity.id && p.name?.toLowerCase() === name.toLowerCase())) return `Another pattern is already named "${name}".`
              result.write.entity.name = name || undefined
            }
            const err = validateSchemaResult(result, model, ctx)
            if (err) return err
            writeModelEntity(result.write)
            return null
          }}
        />
        <DeleteDialogs
          deleteDialogOpen={deleteDialogOpen}
          setDeleteDialogOpen={setDeleteDialogOpen}
          pendingModelDelete={pendingModelDelete}
          setPendingModelDelete={setPendingModelDelete}
          pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex}
          setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
          previewDeleteModelEntity={previewDeleteModelEntity}
          deleteModelEntity={deleteModelEntity}
          deleteAnalysisCommandAt={deleteAnalysisCommandAt}
          onModelDeleted={() => setSelectedModelEntity(null)}
          onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
        />
      </div>
    )
  }

  // ── ANALYSIS PANEL: editing an existing command ───────────────────────────
  if (!isModelPanel && selectedAnalysisCommand) {
    if (selectedAnalysisCommand.type === 'SCRIPT_GROUP') {
      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="border-t p-3 grid gap-2">
            <p className="text-[11px] text-muted-foreground">Script groups are not editable — delete and re-add instead.</p>
            <Button variant="destructive" size="sm" onClick={() => { setPendingAnalysisDeleteIndex(selectedAnalysisIndex); setDeleteDialogOpen(true) }}>Delete</Button>
          </div>
          <DeleteDialogs
            deleteDialogOpen={deleteDialogOpen} setDeleteDialogOpen={setDeleteDialogOpen}
            pendingModelDelete={pendingModelDelete} setPendingModelDelete={setPendingModelDelete}
            pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex} setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
            previewDeleteModelEntity={previewDeleteModelEntity} deleteModelEntity={deleteModelEntity}
            deleteAnalysisCommandAt={deleteAnalysisCommandAt}
            onModelDeleted={() => setSelectedModelEntity(null)} onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
          />
        </div>
      )
    }
    const schema: CommandSchema | null = selectedAnalysisCommand.type === 'ANALYSIS_BLOCK'
      ? blockAsSchema(ANALYSIS_BLOCKS.find((b) => b.id === selectedAnalysisCommand.blockId)!)
      : getSchemaForFn(selectedAnalysisCommand.fn, ctx.ndm)
    if (!schema) {
      return (
        <div className="flex flex-col h-full min-h-0">
          <div className="border-t p-3 grid gap-2">
            <p className="text-[11px] text-muted-foreground">This command type is not editable yet.</p>
            <Button variant="destructive" size="sm" onClick={() => { setPendingAnalysisDeleteIndex(selectedAnalysisIndex); setDeleteDialogOpen(true) }}>Delete</Button>
          </div>
        </div>
      )
    }
    const initial = selectedAnalysisCommand.type === 'ANALYSIS_BLOCK'
      ? { ...selectedAnalysisCommand.params, ...(selectedAnalysisCommand.blockId === 'run-earthquake-analysis' && selectedAnalysisCommand.params.dampingMode === undefined ? { dampingMode: 'Coefficients' } : {}), ...(selectedAnalysisCommand.blockId === 'run-earthquake-analysis' && selectedAnalysisCommand.params.dampingStiffness === undefined ? { dampingStiffness: 'Current' } : {}) }
      : selectedAnalysisCommand.values
    return (
      <div className="flex flex-col h-full min-h-0 overflow-hidden">
        <div className="border-b px-3 py-2 shrink-0">
          <span className="text-xs font-medium text-muted-foreground">Edit Command #{selectedAnalysisIndex! + 1}: {schema.label}</span>
        </div>
        <CommandFormBody
          key={`analysis-edit-${selectedAnalysisIndex}-${schema.cmd}`}
          schema={schema}
          ctx={ctx}
          actionLabel="Save"
          initial={initial}
          onCancel={() => setSelectedAnalysisIndex(null)}
          onDelete={() => { setPendingAnalysisDeleteIndex(selectedAnalysisIndex); setDeleteDialogOpen(true) }}
          submitValues={(values) => {
            const result = schema.create(values, model)
            if (result.target !== 'analysis') return 'Internal error: expected an analysis command.'
            updateAnalysisCommandAt(selectedAnalysisIndex!, result.command)
            setSelectedAnalysisIndex(null)
            return null
          }}
        />
        <DeleteDialogs
          deleteDialogOpen={deleteDialogOpen} setDeleteDialogOpen={setDeleteDialogOpen}
          pendingModelDelete={pendingModelDelete} setPendingModelDelete={setPendingModelDelete}
          pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex} setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
          previewDeleteModelEntity={previewDeleteModelEntity} deleteModelEntity={deleteModelEntity}
          deleteAnalysisCommandAt={deleteAnalysisCommandAt}
          onModelDeleted={() => setSelectedModelEntity(null)} onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
        />
      </div>
    )
  }

  // ── ADD MODE ───────────────────────────────────────────────────────────────
  const previewLine = selectedAddSchema ? commandPreviewLine(selectedAddSchema, Object.keys(activeFormValues).length ? activeFormValues : initialValues(selectedAddSchema, ctx, model), ctx, model.nextIds.material) : null

  return (
    <div className="flex flex-col h-full min-h-0 overflow-hidden">
      <div className="border-b p-3 grid gap-2">
        <Combobox
          items={filteredSchemas}
          filter={null}
          inputValue={query}
          onInputValueChange={setQuery}
          itemToStringLabel={(schema: CommandSchema) => schema.label}
          isItemEqualToValue={(a: CommandSchema, b: CommandSchema) => a.cmd === b.cmd}
          value={selectedAddSchema}
          onValueChange={(schema) => { if (schema) { setSelectedCmd(schema.cmd); setActiveFormValues({}) } }}
        >
          <ComboboxInput placeholder={isModelPanel ? 'Search model commands' : 'Search analysis commands / blocks'} className="h-8 text-xs" showClear />
          <ComboboxContent>
            <ComboboxEmpty>No matching commands.</ComboboxEmpty>
            <ComboboxList>
              {(schema: CommandSchema) => (
                <ComboboxItem key={schema.cmd} value={schema} className="items-start py-1">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate">{schema.label}</span>
                    {schema.description && <span className="truncate text-[10px] text-muted-foreground">{schema.description}</span>}
                  </div>
                </ComboboxItem>
              )}
            </ComboboxList>
          </ComboboxContent>
        </Combobox>
        <div className="text-[11px] text-muted-foreground">
          {filteredSchemas.length} {isModelPanel ? 'model' : 'analysis'} command{filteredSchemas.length === 1 ? '' : 's'}
        </div>
      </div>
      {selectedAddSchema && (
        <div className="border-b px-3 py-2 shrink-0">
          <span className="text-xs font-medium text-muted-foreground">{selectedAddSchema.label}</span>
          {previewLine && <code className="mt-1.5 block overflow-x-auto whitespace-nowrap rounded bg-muted px-2 py-1 text-[11px] font-mono text-foreground/80">{previewLine}</code>}
        </div>
      )}
      {isModelPanel && selectedAddSchema?.fn === 'section' && (
        <div className="border-b p-3 grid gap-2">
          <p className="text-[11px] text-muted-foreground">For a Fiber/NDFiber section, use the dedicated editor instead — it handles patches, layers, and rebar with a live preview.</p>
          <Button size="sm" onClick={() => openSectionDialog(null)}>Open Section Editor…</Button>
        </div>
      )}
      {selectedAddSchema ? (
        <CommandFormBody
          key={`add-${selectedAddSchema.cmd}-${ctx.ndm}-${ctx.ndf}`}
          schema={selectedAddSchema}
          ctx={ctx}
          actionLabel="Add Command"
          initial={initialValues(selectedAddSchema, ctx, model)}
          onValuesChange={(values) => {
            setActiveFormValues(values)
            if (selectedAddSchema.fn === 'uniaxialMaterial') setMaterialPreviewInputMaterial({ matType: String(values.matType ?? ''), values })
          }}
          previewAction={selectedAddSchema.fn === 'uniaxialMaterial' ? { onClick: () => setMaterialPreviewPanelOpen(true) } : undefined}
          lead={selectedAddSchema.fn === 'uniaxialMaterial' ? ({ values, setValue }) => <MaterialUsageField values={values} setValue={setValue} /> : undefined}
          extra={selectedAddSchema.fn === 'section' ? ({ values, setValue }) => values.type === 'ElasticMembranePlateSection' ? <ShellModifiersField values={values} setValue={setValue} /> : null : selectedAddSchema.fn === 'element' ? ({ values, setValue }) => values.eleType === 'zeroLength' ? <ZeroLengthFrictionField values={values} setValue={setValue} /> : null : undefined}
          submitValues={(values) => {
            const idListField = selectedAddSchema.args.find((a) => a.kind === 'idlist')
            if (isModelPanel && idListField) {
              const ids = (values[idListField.name] as number[]) ?? []
              if (!ids.length) return 'Enter at least one node ID.'
              for (const id of ids) {
                const result = selectedAddSchema.create({ ...values, [idListField.name]: id }, model)
                if (result.target === 'model') {
                  const err = validateSchemaResult(result, model, ctx)
                  if (err) return err
                  writeModelEntity(result.write)
                } else {
                  insertAnalysisCommandAt(result.command, analysisInsertionIndex)
                }
              }
              return null
            }
            const result = selectedAddSchema.create(values, model)
            if (result.target === 'model') {
              const err = validateSchemaResult(result, model, ctx)
              if (err) return err
              writeModelEntity(result.write)
            } else {
              insertAnalysisCommandAt(result.command, analysisInsertionIndex)
            }
            return null
          }}
        />
      ) : (
        <div className="flex-1 flex items-center justify-center p-6">
          <p className="text-xs text-muted-foreground text-center">
            {filteredSchemas.length === 0 ? 'No commands match your search.' : 'Search or pick a command above to add it.'}
          </p>
        </div>
      )}
      <DeleteDialogs
        deleteDialogOpen={deleteDialogOpen} setDeleteDialogOpen={setDeleteDialogOpen}
        pendingModelDelete={pendingModelDelete} setPendingModelDelete={setPendingModelDelete}
        pendingAnalysisDeleteIndex={pendingAnalysisDeleteIndex} setPendingAnalysisDeleteIndex={setPendingAnalysisDeleteIndex}
        previewDeleteModelEntity={previewDeleteModelEntity} deleteModelEntity={deleteModelEntity}
        deleteAnalysisCommandAt={deleteAnalysisCommandAt}
        onModelDeleted={() => setSelectedModelEntity(null)} onAnalysisDeleted={() => setSelectedAnalysisIndex(null)}
      />
    </div>
  )
}

function DeleteDialogs({
  deleteDialogOpen, setDeleteDialogOpen,
  pendingModelDelete, setPendingModelDelete,
  pendingAnalysisDeleteIndex, setPendingAnalysisDeleteIndex,
  previewDeleteModelEntity, deleteModelEntity, deleteAnalysisCommandAt,
  onModelDeleted, onAnalysisDeleted,
}: {
  deleteDialogOpen: boolean
  setDeleteDialogOpen: (v: boolean) => void
  pendingModelDelete: { kind: string; id: number } | null
  setPendingModelDelete: (v: { kind: string; id: number } | null) => void
  pendingAnalysisDeleteIndex: number | null
  setPendingAnalysisDeleteIndex: (v: number | null) => void
  previewDeleteModelEntity: (kind: never, id: number) => string[]
  deleteModelEntity: (kind: never, id: number) => void
  deleteAnalysisCommandAt: (index: number) => void
  onModelDeleted: () => void
  onAnalysisDeleted: () => void
}) {
  const dependents = pendingModelDelete ? previewDeleteModelEntity(pendingModelDelete.kind as never, pendingModelDelete.id) : []
  return (
    <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader className="items-start text-left">
          <AlertDialogTitle>Delete{dependents.length ? ' and dependencies' : ''}?</AlertDialogTitle>
          <AlertDialogDescription>
            {dependents.length > 0
              ? `This will also delete ${dependents.length} dependent command${dependents.length === 1 ? '' : 's'}: ${dependents.join(', ')}`
              : 'This action cannot be undone from here (use panel Undo).'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => { setPendingModelDelete(null); setPendingAnalysisDeleteIndex(null) }}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              if (pendingModelDelete) {
                deleteModelEntity(pendingModelDelete.kind as never, pendingModelDelete.id)
                onModelDeleted()
              }
              if (pendingAnalysisDeleteIndex !== null) {
                deleteAnalysisCommandAt(pendingAnalysisDeleteIndex)
                onAnalysisDeleted()
              }
              setPendingModelDelete(null)
              setPendingAnalysisDeleteIndex(null)
            }}
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

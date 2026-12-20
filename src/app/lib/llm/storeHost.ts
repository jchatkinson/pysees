import { opContext, projectState, useAppStore, type AppStore } from '@/app/store/useAppStore'
import { opDef, type OpId, type OutputOf, type ParamsOf } from '@/app/lib/ops/registry'
import type { OpResult } from '@/app/lib/ops/types'
import { withAnalysisModel } from '@/app/lib/analysisModel'
import { withJoistFloors } from '@/app/lib/joistFloors'
import { StepFrameSource } from '@/app/lib/resultsStorage/stepFrames'
import { queryModal } from '@/app/lib/resultsStorage/resultsStorageClient'
import { runSteps, timeRemaining } from '@/app/lib/carapace/runProgress'
import { engineMismatch, useCompanion } from '@/app/lib/companion/client'
import { versions } from './versions'
import { popReplaced, pushReplaced } from './replaced'
import type { ResultType } from '@/app/types/resultsView'
import type { AgentCallResult } from '@/app/lib/companion/protocol'
import { captureHandle } from './captureHandle'
import { captureProject } from '@/app/lib/project/types'
import { callTool } from './index'
import { fromStepFrames } from './runResults'
import { comboKey } from './tools/results'
import { agentConfirm, clientAllowed, logCall, useAgent } from './agentState'
import type { Host, ResultSpec, RunResults, RunState, ToolImage, ViewSpec } from './types'

// ---- revision: bumped by every change to the project, the user's included -----------------------------------------------------------
let rev = 0
useAppStore.subscribe((s, p) => {
  if (s.model !== p.model || s.analysisHistory !== p.analysisHistory || s.gridlines !== p.gridlines || s.levels !== p.levels || s.comboSet !== p.comboSet || s.sectionCuts !== p.sectionCuts || s.savedPlots !== p.savedPlots) rev++
})

// ---- turn grouping: an agent's model changes within a quiet window are one undo step ------------------------------------------------
const QUIET_MS = 20_000
/** A group closes after this long however busy the agent is, so one undo step never swallows a whole session. */
const GROUP_MS = 60_000
let group: { entry: AppStore['modelPast'][number]; length: number; until: number; started: number; tools: string[] } | null = null
let currentTool = ''

/** Whether a project holds anything worth keeping when it is replaced. */
const hasContent = (s: AppStore) => !!(s.model.nodes.size || s.model.elements.size || s.model.materials.size || s.gridlines.length || s.levels.length || s.underlays?.length || s.analysisHistory.commands.length)

/** Reopens the newest project an agent replaced; the message, or null when there is none. `keepCurrent` (the user's Restore) keeps the
 * open project in its place, so restoring can itself be undone the same way. */
export function restoreReplaced(keepCurrent: boolean): string | null {
  const s = useAppStore.getState()
  const r = popReplaced()
  if (!r) return null
  if (keepCurrent && hasContent(s)) pushReplaced({ doc: captureProject(s), fileName: s.projectFileName, tool: 'Restore' })
  s.runOp('project.open', { doc: r.doc, ...(r.fileName ? { fileName: r.fileName } : {}) })
  group = null
  const msg = `Agent: restored the project ${r.tool} replaced`
  useAppStore.setState({ status: `${msg} (its undo history is not restored).` })
  return msg
}

/** Runs an op for the agent; consecutive snapshot changes (nothing else in between, within the quiet window) fold into one undo step. */
function agentOp<K extends OpId>(id: K, params: ParamsOf<K>): OpResult<OutputOf<K>> {
  const before = useAppStore.getState()
  // A replace (new model, template, import) clears undo: keep the project it replaces, so undo (the agent's, or Restore under Agent in
  // the status bar) can bring it back.
  const stash = opDef(id).history === 'replace' && hasContent(before) ? { doc: captureProject(before), fileName: before.projectFileName, tool: currentTool || id } : null
  const r = before.runOp(id, params)
  if (stash && !r.diagnostics?.some((d) => d.severity === 'error')) pushReplaced(stash)
  const s = useAppStore.getState()
  if (opDef(id).history !== 'snapshot' || s.modelPast === before.modelPast) return r
  const tool = currentTool || id
  const top = s.modelPast[s.modelPast.length - 1]
  const intact = group && Date.now() < group.until && Date.now() - group.started < GROUP_MS && before.modelPast.length === group.length && before.modelPast[group.length - 1] === group.entry
  if (intact) {
    // Drop the step this op pushed: the group's entry already holds the model from before the turn.
    const tools = group!.tools.includes(tool) ? group!.tools : [...group!.tools, tool]
    const entry = { label: `Agent: ${tools.slice(0, 4).join(', ')}${tools.length > 4 ? ', …' : ''}`, model: group!.entry.model }
    const past = [...s.modelPast.slice(0, group!.length - 1), entry]
    useAppStore.setState({ modelPast: past })
    group = { entry, length: past.length, until: Date.now() + QUIET_MS, started: group!.started, tools }
  } else {
    const entry = { label: `Agent: ${tool}`, model: top.model }
    const past = [...s.modelPast.slice(0, -1), entry]
    useAppStore.setState({ modelPast: past })
    group = { entry, length: past.length, until: Date.now() + QUIET_MS, started: Date.now(), tools: [tool] }
  }
  return r
}

// ---- results ---------------------------------------------------------------------------------------------------------------------
let cached: { key: string; res: Promise<RunResults | null> } | null = null
function shownRun(s: AppStore): string | null {
  return s.resultsView.runId ?? (s.carapaceRun.status === 'done' ? s.carapaceRun.runId : null)
}
function results(): Promise<RunResults | null> {
  const s = useAppStore.getState(), runId = shownRun(s)
  if (!runId) return Promise.resolve(null)
  const key = `${runId}|${s.resultsEpoch}|${s.carapaceRun.status}`
  if (cached?.key === key) return cached.res
  const model = withJoistFloors(withAnalysisModel(s.model).model).model
  const res = StepFrameSource.open(runId).then((src) => src && fromStepFrames(src, model, async () => { const m = await queryModal(runId); return { nodeTags: m.nodeTags, stages: m.stages } }))
  cached = { key, res }
  return res
}

function runState(): RunState {
  const c = useAppStore.getState().carapaceRun, p = c.progress
  const steps = p ? runSteps(p) : null
  return {
    status: c.status, runId: c.runId, engine: c.engine ?? 'browser', error: c.error,
    diagnostics: c.diagnostics.filter((d) => d.severity === 'error' || d.severity === 'warning').slice(0, 20).map((d) => ({ severity: d.severity, message: d.message })),
    ...(p && steps ? { progress: { steps: steps.done, planned: steps.total, elapsed: Math.round(p.record?.elapsed ?? 0), remaining: timeRemaining(p), rate: p.rate ? Number(p.rate.toPrecision(3)) : null, ...(p.record?.stageId ? { stage: p.record.stageId } : {}), ...(p.record ? { iterations: p.record.iterations.last } : {}) } } : {}),
  }
}

function waitRun(ms: number): Promise<RunState> {
  const busy = () => ['running', 'compiling'].includes(useAppStore.getState().carapaceRun.status)
  if (!busy() || ms <= 0) return Promise.resolve(runState())
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); unsub(); resolve(runState()) }
    const timer = setTimeout(done, ms)
    const unsub = useAppStore.subscribe(() => { if (!busy()) done() })
  })
}

// ---- screenshots -----------------------------------------------------------------------------------------------------------------
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The results view for a result spec, against the shown run. */
async function viewFor(spec: ResultSpec, s: AppStore): Promise<Partial<AppStore['resultsView']>> {
  const res = await results()
  const ndm = s.model.config?.ndm ?? 3, comp = spec.component ?? ''
  const type: ResultType = spec.type === 'reactions' ? 'deformed' : spec.type === 'shear' && /z/i.test(comp) && ndm === 3 ? 'shearZ' : spec.type === 'moment' && /y/i.test(comp) && ndm === 3 ? 'momentY' : spec.type
  const out: Partial<AppStore['resultsView']> = { type, playing: false, stepFrac: 0, showReactions: spec.type === 'reactions', runId: res?.runId ?? null, combo: null }
  if (spec.type === 'contour' && spec.component) out.contour = spec.component as AppStore['resultsView']['contour']
  if (spec.scale !== undefined) { const key = type === 'contour' || type === 'mode' ? 'deformed' : type; if (key in s.resultsView.scales) out.scales = { ...s.resultsView.scales, [key]: spec.scale } }
  if (spec.combo) out.combo = comboKey(s.comboSet, spec.combo)
  if (res && spec.type === 'mode') {
    const modal = await res.modal(), st = spec.case ? modal.stages.find((x) => x.stageId === spec.case) : modal.stages[0]
    if (st) { out.caseStage = st.stageIndex; out.mode = Math.max(0, (spec.mode ?? 1) - 1) }
  } else if (res) {
    const cases = await res.cases(), c = spec.case ? cases.find((x) => x.stageId === spec.case) : cases[cases.length - 1]
    if (c) { const k = spec.step === undefined ? c.count - 1 : spec.step < 0 ? c.count + spec.step : spec.step; out.caseStage = c.stageIndex; out.step = c.first + Math.max(0, Math.min(c.count - 1, k)) }
    // A response spectrum case without a step: its modes combined, as the results views show it.
    if (c?.kind === 'responseSpectrum' && spec.step === undefined && !spec.combo) out.combo = `r:${c.stageId}`
  }
  return out
}

async function screenshot(view: ViewSpec, result: ResultSpec | null, size: number): Promise<ToolImage | null> {
  const get = captureHandle.current
  if (!get) return null
  const s0 = useAppStore.getState()
  const saved = { viewMode: s0.viewMode, isolated: s0.isolated, resultsView: s0.resultsView, orthographic: s0.orthographic }
  const st0 = get(), controls0 = st0.controls as unknown as { target: { clone(): unknown; copy(v: unknown): void }; update(): void } | null
  const pose = { position: st0.camera.position.clone(), quaternion: st0.camera.quaternion.clone(), zoom: (st0.camera as { zoom?: number }).zoom, target: controls0?.target.clone() }
  const grids = s0.gridlines
  // A 2D model is drawn face on (its elevation) unless 3d is asked for.
  const flat = s0.model.config?.ndm === 2 && view.view !== '3d'
  const viewMode: AppStore['viewMode'] = flat ? { kind: 'elevation', gridId: null } : view.view === 'plan' ? { kind: 'plan', level: Number(view.level ?? 0) } : view.view === 'elevation' ? { kind: 'elevation', gridId: grids.find((g) => g.label === view.grid)?.id ?? grids[0]?.id ?? 0 } : { kind: '3d' }
  try {
    useAppStore.setState((s) => ({
      viewMode, isolated: view.target ?? null,
      resultsView: { ...s.resultsView, ...(result ? {} : { type: 'none' as const }) },
      viewportAction: { kind: 'fit', token: (s.viewportAction?.token ?? 0) + 1 },
    }))
    if (result) { const rv = await viewFor(result, useAppStore.getState()); useAppStore.setState((s) => ({ resultsView: { ...s.resultsView, ...rv } })) }
    // Let React commit, the view fit, and the results views fetch their step.
    await frame(); await frame()
    useAppStore.setState((s) => ({ viewportAction: { kind: 'fit', token: (s.viewportAction?.token ?? 0) + 1 } }))
    await frame(); await sleep(result ? 900 : 250)
    // Once more: a plan or elevation gets its own camera, sized only after it mounts.
    useAppStore.setState((s) => ({ viewportAction: { kind: 'fit', token: (s.viewportAction?.token ?? 0) + 1 } }))
    await frame(); await frame()
    // A drawn result (an exaggerated deformed shape, diagrams) reaches past the model's bounds: one step out.
    if (result) { useAppStore.getState().requestViewportAction('zoomOut'); await frame(); await frame() }
    const st = get()
    st.gl.render(st.scene, st.camera)
    const src = st.gl.domElement
    const k = Math.min(1, size / Math.max(src.width, src.height))
    const out = document.createElement('canvas')
    out.width = Math.round(src.width * k); out.height = Math.round(src.height * k)
    out.getContext('2d')!.drawImage(src, 0, 0, out.width, out.height)
    return { data: out.toDataURL('image/jpeg', 0.85).split(',')[1], mimeType: 'image/jpeg' }
  } finally {
    useAppStore.setState(saved)
    await frame(); await frame()
    const st = get()
    if (st) {
      st.camera.position.copy(pose.position); st.camera.quaternion.copy(pose.quaternion)
      if (pose.zoom !== undefined && 'zoom' in st.camera) { (st.camera as { zoom: number }).zoom = pose.zoom; st.camera.updateProjectionMatrix() }
      const c = st.controls as unknown as typeof controls0
      if (c && pose.target) { c.target.copy(pose.target); c.update() }
      st.invalidate()
    }
  }
}

// ---- the host ------------------------------------------------------------------------------------------------------------------
const pdf: NonNullable<Host['pdf']> = {
  async store(bytes, name) {
    const { putPdf } = await import('@/app/lib/underlays/fileStore'), { openPdf, pageSizes } = await import('@/app/lib/underlays/pdfRender')
    const doc = await openPdf(bytes)
    try { return { hash: await putPdf(bytes, name), pages: await pageSizes(doc) } } finally { void doc.loadingTask.destroy() }
  },
  async text(hash, page) {
    const { storedDoc } = await import('@/app/lib/underlays/pdfRender')
    const doc = await storedDoc(hash)
    if (!doc || page < 1 || page > doc.numPages) return null
    const p = await doc.getPage(page), vp = p.getViewport({ scale: 1 }), tc = await p.getTextContent()
    // Page points as the underlay shows them (the page's /Rotate applied), y up from the bottom left.
    return {
      size: [vp.width, vp.height],
      items: tc.items.flatMap((it) => {
        if (!('str' in it) || !it.str.trim()) return []
        const [a, b, c, d, e, f] = it.transform, h = Math.hypot(c, d), along = Math.hypot(a, b) || 1, up = h || 1
        const [x, yDown] = vp.convertToViewportPoint(e, f)
        // The run's middle: half its width along the text, and about half a capital's height (0.35 of the font size) above the baseline,
        // which is where a grid bubble's line passes through its letter.
        const [cx, cyDown] = vp.convertToViewportPoint(e + (a / along) * it.width / 2 + (c / up) * 0.35 * h, f + (b / along) * it.width / 2 + (d / up) * 0.35 * h)
        return [{ str: it.str, x, y: vp.height - yDown, h, w: it.width, cx, cy: vp.height - cyDown }]
      }),
    }
  },
}

export const storeHost: Host = {
  pdf,
  project: () => projectState(useAppStore.getState()),
  selection: () => opContext(useAppStore.getState()).selection,
  view: () => useAppStore.getState().viewMode,
  revision: () => rev,
  fileName: () => useAppStore.getState().projectFileName || 'untitled',
  op: agentOp,
  undo: (n) => {
    const out: string[] = []
    for (let i = 0; i < n; i++) {
      const s = useAppStore.getState()
      if (s.modelPast.length) { out.push(s.modelPast[s.modelPast.length - 1].label); s.modelUndo(); continue }
      // Nothing left to undo since the agent replaced the model: restore the project it replaced.
      const r = restoreReplaced(false)
      if (!r) break
      out.push(r)
    }
    group = null
    return out
  },
  redo: (n) => { const out: string[] = []; for (let i = 0; i < n; i++) { const s = useAppStore.getState(); if (!s.modelFuture.length) break; out.push(s.modelFuture[0].label); s.modelRedo() } group = null; return out },
  results,
  resultsStale: () => false, // the store clears results when the model changes
  runOptions: () => useAppStore.getState().runOptions,
  async startRun(engine, options = {}) {
    const s = useAppStore.getState()
    if (engine === 'native') {
      const c = useCompanion.getState(), why = c.status !== 'paired' ? 'The companion is not connected.' : engineMismatch(c.info)
      if (why) return { status: 'error', runId: null, error: `No native runs: ${why}` }
      void s.runNative(options)
    } else {
      // runCarapace reads the options before its first await: set them for this run only.
      const saved = s.runOptions
      useAppStore.setState({ runOptions: { ...saved, ...options } })
      void s.runCarapace()
      useAppStore.setState({ runOptions: saved })
    }
    await frame()
    return runState()
  },
  runState, waitRun,
  cancelRun: () => useAppStore.getState().cancelCarapaceRun(),
  confirm: (message) => agentConfirm(message, currentTool),
  versions,
  screenshot,
  show: (t) => {
    useAppStore.setState({ selectedNodeIds: t.nodes, selectedElementIds: t.elements })
  },
}

// ---- calls from the companion --------------------------------------------------------------------------------------------------
let queue: Promise<unknown> = Promise.resolve()
const errorResult = (text: string): AgentCallResult => ({ content: [{ type: 'text', text }], isError: true })

/** One agent call: the client's access (the user's choice, kept in this browser), then the tool, one call at a time, logged. */
export function handleAgentCall(name: string, args: unknown, client: string): Promise<AgentCallResult> {
  const run = async (): Promise<AgentCallResult> => {
    const a = useAgent.getState()
    if (a.paused) return errorResult('The user paused agent access in PySees. Ask them to resume it (the Agent button in the status bar).')
    if (!(await clientAllowed(client))) return errorResult('The user declined agent access to this project (they can allow it again under Agent in the status bar).')
    const t0 = performance.now()
    useAgent.setState({ busy: { client, tool: name } })
    currentTool = name
    try {
      const r = await callTool(storeHost, name, args)
      const text = r.content.find((c) => c.type === 'text')
      logCall({ time: Date.now(), client, tool: name, args: JSON.stringify(args ?? {}).slice(0, 300), ok: !r.isError, summary: r.isError ? (text && 'text' in text ? text.text.slice(0, 200) : 'error') : (r.out.data as { message?: string } | undefined)?.message ?? (r.content.some((c) => c.type === 'image') ? 'screenshot' : 'done'), ms: Math.round(performance.now() - t0) })
      return { content: r.content, ...(r.isError ? { isError: true } : {}) }
    } finally { currentTool = ''; useAgent.setState({ busy: null }) }
  }
  const p = queue.then(run, run)
  queue = p.catch(() => {})
  return p
}

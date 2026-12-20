import type { Model } from '@/app/types/model'
import { buildLayout, timelineCases, type StepFrameSource } from '@/app/lib/resultsStorage/stepFrames'
import type { StoreRun } from '@/app/lib/resultsStore/storeRun'
import type { ModalStageResult } from '@/app/types/resultsStorage'
import type { RunResults } from './types'

/** A run read through the results views' `StepFrameSource` (the tab). */
export function fromStepFrames(src: StepFrameSource, model: Model, modal: () => Promise<{ nodeTags: number[]; stages: ModalStageResult[] }>): RunResults {
  return {
    runId: src.runId, layout: src.layout, model, cases: () => src.cases(), getSince: (s, b) => src.getSince(s, b), descriptive: () => src.descriptive(), stageEnds: (i) => src.stageEnds(i), modal,
    extents: (range, kinds) => src.extents(range, kinds),
    history: async (idx) => { const [t, data] = await Promise.all([src.timeline(), src.columns(idx)]); return { pseudoTime: t.pseudoTime, stage: t.stage, data } },
  }
}

/** A run read straight from its store (tests, and anywhere without the storage worker). */
export function fromStoreRun(runId: string, run: StoreRun, model: Model): RunResults {
  const layout = buildLayout(run.metadata(), run.info.recorders, run.info.stages)
  const descriptive = [...layout.columns.studWall.values()].flatMap(({ offset, labels }) => labels.flatMap((l, k) => (l.startsWith('members.') || l.endsWith('.x') ? [offset + k] : [])))
  const row = async (s: number) => (s >= 0 && s < run.sampleCount ? await run.pyseesRows(s, 1) : null)
  return {
    runId, layout, model,
    cases: async () => timelineCases(run.stage, layout.stages),
    getSince: async (s, base) => {
      const f = await row(s)
      if (!f) return null
      if (base !== null) { const b = await row(base); if (b) { for (let i = 1; i < f.length; i++) if (!descriptive.includes(i)) f[i] -= b[i] } }
      return { step: s, pseudoTime: f[0], row: f }
    },
    descriptive: () => descriptive,
    stageEnds: (i) => run.stageEnds(i),
    extents: (range, kinds) => run.extents(range, kinds),
    modal: () => run.modal(),
    history: async (idx) => { const c = await run.columns(idx); return { pseudoTime: c.pseudoTime, stage: c.stage, data: c.data } },
  }
}

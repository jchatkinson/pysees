/// <reference types="node" />
import { writeFileSync } from 'node:fs'
import { describe, it } from 'vitest'
import { serializeProject } from '@/app/lib/project/serialize'
import { captureProject } from '@/app/lib/project/types'
import { DEFAULT_PLOT_VIEW } from '@/app/types/plotView'
import { DEFAULT_RESULTS_VIEW } from '@/app/types/resultsView'
import { frame3dTemplate } from '@/app/lib/templates'
import { modelFromWrites } from '@/app/lib/commands/testkit'

/**
 * Writes the project `scripts/perf-e2e.mjs` times in the browser: the 3D frame template (FRAME=stories,baysX,baysY; default 12,4,4) with
 * its whole analysis (modal, gravity, the earthquake cut to STEPS steps (default 1000), reset, gravity, pushover) and whole-model recorders
 * with velocities and accelerations. `E2E_PROJECT=public/perf-frame.pysees.py npx vitest run src/app/lib/perf/e2eProject`.
 */
describe.skipIf(!process.env.E2E_PROJECT)('browser timing project', () => {
  it('writes the frame project', () => {
    const [stories, baysX, baysY] = (process.env.FRAME ?? '12,4,4').split(',').map(Number)
    const steps = Number(process.env.STEPS ?? 1000)
    const t = frame3dTemplate({ stories, storyH: 3.5, baysX, bayX: 6, baysY, bayY: 6 })
    const history = t.analysisCommands.map((c) => c.type === 'ANALYSIS_BLOCK' && c.blockId === 'run-earthquake-analysis' ? { ...c, params: { ...c.params, nSteps: steps } } : c)
    const doc = captureProject({
      model: modelFromWrites(t.ndm, t.ndf, t.writes), analysisHistory: { commands: history, cursor: history.length - 1 }, gridlines: [], levels: [],
      nextGridlineId: 1, nextLevelId: 1, savedPlots: [], nextSavedPlotId: 1, activeSavedPlotId: null,
      viewSettings: {}, unitPrefs: {}, hiddenLoadPatterns: [], resultsView: DEFAULT_RESULTS_VIEW, plotView: DEFAULT_PLOT_VIEW,
    })
    writeFileSync(process.env.E2E_PROJECT!, serializeProject(doc))
  })
})

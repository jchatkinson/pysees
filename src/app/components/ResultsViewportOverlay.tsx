import { useEffect } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { useModalResults } from '@/app/lib/resultsStorage/useModalResults'
import { resolveComboPick } from '@/app/types/combos'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { usePlayback } from '@/app/lib/usePlayback'
import { useModeAnimation } from '@/app/lib/useModeAnimation'
import { modeTimingText } from '@/app/lib/modal'

/**
 * What results need in the viewport whatever panel is open: step playback and mode animation, the result type kept valid for the case
 * (modes for a modal case, steps' results otherwise), and the current mode's period readout. Controls live in the Results ribbon tab and
 * the right panel's Results tab.
 */
export function ResultsViewportOverlay() {
  const runId = useAppStore((s) => s.resultsView.runId)
  const type = useAppStore((s) => s.resultsView.type)
  const modeIndex = useAppStore((s) => s.resultsView.mode)
  const set = useAppStore((s) => s.setResultsView)
  const digits = useAppStore((s) => s.numberFormat.digits)
  const { cases, current, series } = useCurrentCase()
  usePlayback(series?.first ?? 0, series ? series.first + series.count - 1 : 0)
  useModeAnimation()
  const modal = useModalResults(runId)
  const stage = current?.kind === 'modal' ? modal?.stages.find((s) => s.stageIndex === current.stageIndex) : undefined
  const mode = stage?.modes[modeIndex] ?? stage?.modes[0]

  // A load combination is drawn from static cases whatever case is selected: never modes.
  const combo = useAppStore((s) => resolveComboPick(s.resultsView.combo, s.comboSet) !== null)
  // Picking a case sets its type (the ribbon's case list does too), so a type that doesn't fit the case was asked for in the Show group:
  // Modes on a static case or a combination goes to the run's first modal case (or back to Deformed when it has none), another result on
  // a modal case to the run's last case with steps (or back to Modes when it has none).
  useEffect(() => {
    if (!current) return
    if (type === 'mode' && (combo || current.kind !== 'modal')) {
      const modalCase = cases?.find((c) => c.kind === 'modal')
      if (modalCase) set({ combo: null, caseStage: modalCase.stageIndex, mode: 0, phase: 0, playing: false })
      else set({ type: 'deformed' })
    } else if (!combo && current.kind === 'modal' && type !== 'mode' && type !== 'none') {
      const stepped = cases?.filter((c) => c.kind !== 'modal' && c.count > 0).at(-1)
      if (stepped) set({ caseStage: stepped.stageIndex, step: stepped.first + stepped.count - 1, stepFrac: 0, playing: false })
      else set({ type: 'mode' })
    }
  }, [cases, current, type, set, combo])

  if (type !== 'mode' || !mode || !stage) return null
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-40 rounded-md bg-background/85 px-3 py-1.5 text-sm shadow">
      <span className="font-medium">Mode {Math.min(modeIndex, stage.modes.length - 1) + 1}</span> — {modeTimingText(mode, digits)}
    </div>
  )
}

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
  const { current, series } = useCurrentCase()
  usePlayback(series?.first ?? 0, series ? series.first + series.count - 1 : 0)
  useModeAnimation()
  const modal = useModalResults(runId)
  const stage = current?.kind === 'modal' ? modal?.stages.find((s) => s.stageIndex === current.stageIndex) : undefined
  const mode = stage?.modes[modeIndex] ?? stage?.modes[0]

  // A load combination is drawn from static cases whatever case is selected: never modes.
  const combo = useAppStore((s) => resolveComboPick(s.resultsView.combo, s.comboSet) !== null)
  useEffect(() => {
    if (!current) return
    if (combo) { if (type === 'mode') set({ type: 'deformed' }); return }
    if (current.kind === 'modal' && type !== 'mode' && type !== 'none') set({ type: 'mode' })
    else if (current.kind !== 'modal' && type === 'mode') set({ type: 'deformed' })
  }, [current, type, set, combo])

  if (type !== 'mode' || !mode || !stage) return null
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-40 rounded-md bg-background/85 px-3 py-1.5 text-sm shadow">
      <span className="font-medium">Mode {Math.min(modeIndex, stage.modes.length - 1) + 1}</span> — {modeTimingText(mode, digits)}
    </div>
  )
}

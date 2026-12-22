import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { pierReader, wallPiers, type WallPier } from '@/app/lib/wallPiers'
import { mapSource, useResultFrame } from './useResultFrame'
import { useResultsModel } from './useResultsModel'
import { useResultsSource } from './useResultsSource'

const NONE: WallPier[] = []

/** The walls as piers and their forces at the shown step, case or combination (`pierReader`'s layout; null while they load). None before a run, or when `on` is false. `rowAt`
 * reads them at another step (null without walls), and `key` names what is shown besides the step. */
export function useWallPiers(on = true): { piers: WallPier[]; values: Float64Array | null; rowAt: ((step: number) => Promise<Float64Array | null>) | null; key: string } {
  const runId = useAppStore((s) => (on ? s.resultsView.runId : null))
  const step = useAppStore((s) => s.resultsView.step)
  const authored = useAppStore((s) => s.model)
  const analysis = useResultsModel()
  const source = useResultsSource(runId)
  const query = useResultFrame()
  const piers = useMemo(() => (source ? wallPiers(authored, analysis) : NONE), [source, authored, analysis])
  // Put through the reader mode by mode and case by case, then combined.
  const mapped = useMemo(() => (source && piers.length ? mapSource(source, pierReader(piers, source.layout)) : null), [source, piers])
  const [loaded, setLoaded] = useState<{ key: string; mapped: typeof mapped; values: Float64Array } | null>(null)
  const key = `${query.key}|${step}`
  useEffect(() => {
    if (!mapped) return
    let live = true
    query.rowOf(mapped, step).then((row) => { if (live && row) setLoaded({ key, mapped, values: row.slice(1) }) }).catch(() => {})
    return () => { live = false }
  }, [mapped, step, query, key])
  const read = useCallback((at: number) => query.rowOf(mapped!, at).then((row) => row && row.slice(1)), [query, mapped])
  return { piers, rowAt: mapped && read, key: query.key, values: loaded?.key === key && loaded.mapped === mapped ? loaded.values : null }
}

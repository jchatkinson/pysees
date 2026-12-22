import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useCurrentCase } from '@/app/lib/resultsStorage/useCases'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { comboLabel } from '@/app/types/combos'
import { caseResultExtrema, type ResultExtrema, type ResultExtreme } from '@/app/lib/resultsExtrema'
import { buildSceneIndex } from './r3f/sceneIndex'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { SHELL_RESULTANT_LABELS } from '@/app/lib/shellContour'
import { isDiagramType, type ResultType } from '@/app/types/resultsView'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { useUnits } from '@/app/lib/units/useUnits'
import { resultUnit, withUnit } from '@/app/lib/units/resultUnits'

const labels: Partial<Record<ResultType, string>> = { deformed: 'Displacement |u|', axial: 'Axial force (P)', shear: 'Shear force (V2)', shearZ: 'Shear force (V3)', torsion: 'Torsion (T)', moment: 'Bending moment (M3)', momentY: 'Bending moment (M2)' }

export function ResultExtremaOverlay() {
  const runId = useAppStore((s) => s.resultsView.runId)
  const type = useAppStore((s) => s.resultsView.type)
  const contour = useAppStore((s) => s.resultsView.contour)
  const walls = useAppStore((s) => s.resultsView.wallResults)
  const { piers, rowAt } = useWallPiers(useAppStore((s) => s.resultsView.wallDiagrams) && isDiagramType(type))
  const own = useMemo(() => (rowAt ? { piers, rowAt } : null), [piers, rowAt])
  const model = useResultsModel()
  const rf = useResultFormat()
  const units = useUnits()
  const fmt = (v: number) => rf.value(v, 0, false)
  const source = useResultsSource(runId)
  const { current } = useCurrentCase()
  const query = useResultFrame()
  // A combination is one row: scan it as a one-step case.
  const first = query.pick ? 0 : current?.first ?? 0, count = query.pick ? 1 : current?.count ?? 0
  const index = useMemo(() => buildSceneIndex(model.nodes, model.elements, model.geomTransfs, model.config?.ndm ?? 2), [model])
  const cache = useMemo(() => ({ source, index, values: new Map<string, ResultExtrema | null>() }), [source, index])
  const key = `${query.key}:${first}:${count}:${type}:${contour}:${walls}:${!!own}`
  const [loaded, setLoaded] = useState<{ cache: typeof cache; key: string; extrema: ResultExtrema | null; error?: boolean } | null>(null)
  const visible = !!source && count > 0 && (!!query.pick || current?.kind !== 'modal') && type !== 'none' && type !== 'mode'
  useEffect(() => {
    if (!visible || !source) return
    const controller = new AbortController()
    const calculation = cache.values.has(key) ? Promise.resolve(cache.values.get(key) ?? null) : caseResultExtrema(query.pick ? { layout: source.layout, get: (step) => query.frame(source, step) } : source, index, first, count, type, contour, controller.signal, walls, own)
    calculation.then((extrema) => {
      if (!controller.signal.aborted) { cache.values.set(key, extrema); setLoaded({ cache, key, extrema }) }
    }).catch(() => { if (!controller.signal.aborted) setLoaded({ cache, key, extrema: null, error: true }) })
    return () => controller.abort()
  }, [source, index, first, count, type, contour, visible, key, cache, walls, query, own])
  if (!visible) return null
  const result = loaded?.cache === cache && loaded.key === key ? loaded : null
  const title = type === 'axial' && walls === 'members' && index.studWalls.length ? 'Member axial force (P)' : type === 'contour' ? SHELL_RESULTANT_LABELS[contour] : model.config?.ndm === 2 && type === 'shear' ? 'Shear force (V)' : model.config?.ndm === 2 && type === 'moment' ? 'Bending moment (M)' : labels[type]
  const u = resultUnit(units, type, contour)
  const detail = (r: ResultExtreme) => <><span className="font-medium tabular-nums">{withUnit(fmt(u.toDisplay(r.value)), u.symbol)}</span> · {r.wall !== undefined ? `Wall ${r.wall}` : `${r.target} #${r.id}`}{!query.pick && <> · step {r.step - first} · t = {fmt(r.time)}</>}</>
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 max-w-[calc(100%-1.5rem)] rounded-md bg-background/85 px-3 py-1.5 text-xs shadow">
      <div className="font-medium">{title} · {query.pick ? comboLabel(query.pick) : 'case extrema'}</div>
      {result?.extrema ? <div className="grid gap-0.5"><div>Max {detail(result.extrema.max)}</div><div>Min {detail(result.extrema.min)}</div></div>
        : <div className="text-muted-foreground">{!result ? 'Calculating…' : result.error ? 'Unable to load extrema.' : 'No recorded values.'}</div>}
    </div>
  )
}

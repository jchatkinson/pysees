import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { buildSceneIndex } from './r3f/sceneIndex'
import { memberDetailOf, seriesAt, seriesExtremes, type DetailSeries } from '@/app/lib/memberDetail'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { niceTicks } from '@/app/lib/plot/geometry'
import { comboLabel } from '@/app/types/combos'

const W = 300, H = 64, PAD = 4

/** One quantity along the member: the curve filled to zero (blue positive, red negative), the station cursor and the extremes. */
function StationChart({ x, s, at, onCursor, fmt }: { x: Float64Array; s: DetailSeries; at: number; onCursor: (x: number) => void; fmt: (v: number) => string }) {
  const L = x[x.length - 1], v = s.values
  const { min, max } = seriesExtremes(x, v)
  const t = niceTicks(Math.min(0, min.value), Math.max(0, max.value), 2)
  const lo = t.min, hi = t.max === t.min ? t.min + 1 : t.max
  const px = (xx: number) => PAD + (xx / L) * (W - 2 * PAD), py = (vv: number) => PAD + ((hi - vv) / (hi - lo)) * (H - 2 * PAD)
  const line = Array.from(v, (vv, k) => `${k ? 'L' : 'M'}${px(x[k]).toFixed(1)} ${py(vv).toFixed(1)}`).join('')
  const area = `${line}L${px(L)} ${py(0)}L${px(0)} ${py(0)}Z`
  const ref = useRef<SVGSVGElement>(null)
  const pick = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); onCursor(Math.min(L, Math.max(0, ((e.clientX - r.left) / r.width * W - PAD) / (W - 2 * PAD) * L))) }
  const id = `clip-${s.key}`
  return (
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} className="w-full touch-none cursor-ew-resize select-none" style={{ height: H }}
      onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); pick(e) }} onPointerMove={(e) => { if (e.buttons & 1) pick(e) }}>
      <defs>
        <clipPath id={`${id}-p`}><rect x={0} y={0} width={W} height={py(0)} /></clipPath>
        <clipPath id={`${id}-n`}><rect x={0} y={py(0)} width={W} height={H} /></clipPath>
      </defs>
      <path d={area} fill="#2563eb" fillOpacity={0.18} clipPath={`url(#${id}-p)`} />
      <path d={area} fill="#dc2626" fillOpacity={0.18} clipPath={`url(#${id}-n)`} />
      <line x1={px(0)} x2={px(L)} y1={py(0)} y2={py(0)} stroke="currentColor" strokeOpacity={0.35} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={1.25} vectorEffect="non-scaling-stroke" />
      {[max, min].filter((m, k) => k === 0 || m.x !== max.x).map((m, k) => m.value !== 0 && (
        <g key={k}><circle cx={px(m.x)} cy={py(m.value)} r={2.5} fill="currentColor" />
          <text x={Math.min(W - 2, Math.max(2, px(m.x)))} y={m.value >= 0 ? py(m.value) + 11 : py(m.value) - 4} fontSize={9} textAnchor={px(m.x) > W - 40 ? 'end' : px(m.x) < 40 ? 'start' : 'middle'} className="fill-muted-foreground">{fmt(m.value)}</text></g>
      ))}
      <line x1={px(at)} x2={px(at)} y1={0} y2={H} stroke="#f59e0b" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      <circle cx={px(at)} cy={py(seriesAt(x, v, at))} r={3} fill="#f59e0b" />
    </svg>
  )
}

/**
 * P, V, M (V2, V3, T, M2, M3 in 3D) and deflection along one beam-column at the shown step or combination, with a cursor dragged along the
 * member (or typed as a distance) and each quantity's max and min. Opened from the ribbon or the viewport's context menu.
 */
export function MemberDetailPanel() {
  const id = useAppStore((s) => s.memberDetailId)
  const close = () => useAppStore.getState().setMemberDetailId(null)
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const model = useResultsModel()
  const source = useResultsSource(id !== null ? runId : null)
  const query = useResultFrame()
  const units = useUnits()
  const rf = useResultFormat()
  const index = useMemo(() => (id === null ? null : buildSceneIndex(model.nodes, model.elements, model.geomTransfs, model.config?.ndm ?? 2)), [id, model])
  const [frame, setFrame] = useState<{ key: string; row: Float64Array } | null>(null)
  const key = `${query.key}|${step}`
  useEffect(() => {
    if (!source || id === null) return
    let live = true
    query.frame(source, step).then((f) => { if (live && f) setFrame({ key, row: f.row.slice() }) }).catch(() => {})
    return () => { live = false }
  }, [source, step, query, key, id])
  const element = id !== null ? model.elements.get(id) : undefined
  const detail = useMemo(() => (index && source && element && frame?.key === key ? memberDetailOf(index, source.layout, frame.row, model.elements, element.id) : null), [index, source, element, frame, key, model])
  const [cursor, setCursor] = useState<{ id: number | null; x: number }>({ id: null, x: 0 })
  if (id === null || !element) return null
  const at = cursor.id === id && detail ? Math.min(cursor.x, detail.length) : (detail?.length ?? 0) / 2
  const show = (cat: DetailSeries['cat'], v: number) => rf.value(units.toDisplay(cat, v), 0, false)
  const sym = (cat: DetailSeries['cat']) => (units.active ? units.symbol(cat) : '')
  // A quantity that is round-off over the whole member (V3 under gravity on a level beam) is left out.
  const peak = (cat: string) => Math.max(0, ...(detail?.series ?? []).filter((s) => s.cat === cat).flatMap((s) => Array.from(s.values, Math.abs)))
  const shown = (detail?.series ?? []).filter((s) => Math.max(...Array.from(s.values, Math.abs)) > 1e-9 * peak(s.cat))
  const title = typeof element.args.label === 'string' ? element.args.label : `${element.eleType} ${id}`
  return (
    <div className="absolute right-3 bottom-3 z-20 flex max-h-[calc(100%-1.5rem)] w-[360px] flex-col rounded-md border bg-background/95 text-xs shadow-lg">
      <div className="flex items-center gap-2 border-b px-2 py-1">
        <span className="font-medium truncate">{title}</span>
        <span className="text-muted-foreground truncate">{query.pick ? comboLabel(query.pick) : `step ${step}`}</span>
        <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label="Close member detail" onClick={close}><X /></Button>
      </div>
      {!runId ? <p className="p-2 text-muted-foreground">Run an analysis to see this member's results.</p>
        : !detail ? <p className="p-2 text-muted-foreground">{frame?.key === key ? 'Member detail covers two-node beam-columns with recorded end forces.' : 'Loading…'}</p> : (
          <div className="min-h-0 overflow-y-auto px-2 py-1.5 grid gap-1">
            <div className="flex items-center gap-1 text-muted-foreground">
              <span>Station x =</span>
              <input key={`${id}:${at}`} defaultValue={show('length', at)} className="w-20 border bg-transparent px-1 text-right tabular-nums text-foreground"
                onBlur={(e) => { const v = units.parse('length', e.target.value); if (v !== null && Number.isFinite(v)) setCursor({ id, x: Math.min(detail.length, Math.max(0, v)) }) }}
                onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
              <span>{sym('length')} of {show('length', detail.length)} {sym('length')} · drag on a chart</span>
            </div>
            {shown.map((s) => {
              const ex = seriesExtremes(detail.x, s.values)
              return (
                <div key={s.key} className="grid gap-0.5">
                  <div className="flex items-baseline gap-2">
                    <span className="w-6 font-medium">{s.label}</span>
                    <span className="tabular-nums text-amber-600">{show(s.cat, seriesAt(detail.x, s.values, at))} {sym(s.cat)}</span>
                    <span className="ml-auto text-[10px] text-muted-foreground tabular-nums">max {show(s.cat, ex.max.value)} @ {show('length', ex.max.x)} · min {show(s.cat, ex.min.value)} @ {show('length', ex.min.x)}</span>
                  </div>
                  <StationChart x={detail.x} s={s} at={at} onCursor={(x) => setCursor({ id, x })} fmt={(v) => show(s.cat, v)} />
                </div>
              )
            })}
            {detail.note && <p className="text-[10px] text-muted-foreground">{detail.note}</p>}
          </div>
        )}
    </div>
  )
}

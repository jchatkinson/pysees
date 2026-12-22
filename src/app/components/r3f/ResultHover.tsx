import { useEffect, useState } from 'react'
import { Html } from '@react-three/drei'
import { useAppStore } from '@/app/store/useAppStore'
import { useResultsSource } from '@/app/lib/resultsStorage/useResultsSource'
import { useResultFrame } from '@/app/lib/resultsStorage/useResultFrame'
import { useResultsModel } from '@/app/lib/resultsStorage/useResultsModel'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { hoverTable, useHoverable, useResultHover, wallHover } from './resultHover'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { isDiagramType } from '@/app/types/resultsView'
import { meshOwner } from '@/app/lib/autoMesh'
import { PIER_VALUES } from '@/app/lib/wallPiers'

const TOOLTIP_STYLE: React.CSSProperties = {
  fontSize: 11, lineHeight: '15px', color: 'var(--popover-foreground)', background: 'var(--popover)', border: '1px solid var(--border)', borderRadius: 3,
  padding: '4px 6px', pointerEvents: 'none', userSelect: 'none', transform: 'translate(12px, -50%)', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums',
}

/** The hovered element's results at the shown step (or its change over the case), in display units, as small tables. */
export function ResultHoverTooltip() {
  const hover = useResultHover((s) => s.hover)
  const hoverable = useHoverable()
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const model = useResultsModel()
  const { piers, values } = useWallPiers(useAppStore((s) => isDiagramType(s.resultsView.type)) && hoverable)
  const query = useResultFrame()
  const source = useResultsSource(runId)
  const units = useUnits()
  const rf = useResultFormat()
  const [frame, setFrame] = useState<{ key: string; row: Float64Array } | null>(null)
  const key = `${query.key}|${step}`
  useEffect(() => {
    if (!source) return
    let live = true
    query.frame(source, step).then((f) => { if (live && f) setFrame({ key, row: f.row.slice() }) }).catch(() => {})
    return () => { live = false }
  }, [source, step, query, key])
  useEffect(() => { if (!hoverable) useResultHover.setState({ hover: null }) }, [hoverable])
  if (!hover || !hoverable || !source || frame?.key !== key) return null
  const fmt = (cat: Parameters<typeof units.toDisplay>[0], v: number) => rf.value(units.toDisplay(cat, v), 0, false), unit = (cat: Parameters<typeof units.symbol>[0]) => (units.active ? units.symbol(cat) : '')
  // With a member force shown, a wall gives its own forces rather than the hovered shell's stresses.
  const el = piers.length ? model.elements.get(hover.id) : undefined, area = el && meshOwner(el), n = area === undefined ? -1 : piers.findIndex((p) => p.areas.includes(area))
  const t = n >= 0 ? values && wallHover(piers[n].name, values.subarray(PIER_VALUES * n, PIER_VALUES * (n + 1)), fmt, unit) : hoverTable(model, source.layout, frame.row, hover.id, hover.point, fmt, unit)
  if (!t) return null
  return (
    <Html position={hover.point} style={TOOLTIP_STYLE} zIndexRange={[30, 30]}>
      <div style={{ fontWeight: 600, marginBottom: 2 }}>{t.title}</div>
      {t.sections.map((s, i) => (
        <table key={i} style={{ borderCollapse: 'collapse', marginTop: i ? 4 : 0 }}>
          <thead><tr>{s.head.map((h, k) => <th key={k} style={{ fontWeight: 500, color: 'var(--muted-foreground)', textAlign: k ? 'right' : 'left', padding: '0 4px', borderBottom: '1px solid var(--border)' }}>{h}</th>)}</tr></thead>
          <tbody>{s.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} style={{ textAlign: k && k < r.length - 1 ? 'right' : 'left', padding: '0 4px', color: k === r.length - 1 ? 'var(--muted-foreground)' : undefined }}>{c}</td>)}</tr>)}</tbody>
          {s.note && <tfoot><tr><td colSpan={s.head.length} style={{ color: 'var(--muted-foreground)', padding: '1px 4px 0' }}>{s.note}</td></tr></tfoot>}
        </table>
      ))}
    </Html>
  )
}

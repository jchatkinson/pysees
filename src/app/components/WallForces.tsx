import { useMemo, useState } from 'react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { useAppStore } from '@/app/store/useAppStore'
import { useWallPiers } from '@/app/lib/resultsStorage/useWallPiers'
import { PIER_FORCES, PIER_VALUES, type WallPier } from '@/app/lib/wallPiers'
import { levelElevations } from '@/app/lib/levels'
import { useUnits } from '@/app/lib/units/useUnits'
import { useResultFormat } from '@/app/lib/useResultFormat'
import { ResultsSection } from './ResultsDisplaySettings'

const storyOf = (p: WallPier) => `${p.bottom.z.toPrecision(7)}|${p.top.z.toPrecision(7)}`
const EDGES = [{ value: 'bottom', label: 'Bottom' }, { value: 'top', label: 'Top' }]

/** Each wall's integrated forces (P, V2, V3, T, M2, M3) at the bottom or top of a story, at the shown step, case or combination; a click selects the wall. */
export function WallForces() {
  const { piers, values } = useWallPiers()
  const levels = useAppStore((s) => s.levels)
  const selected = useAppStore((s) => s.selectedElementIds)
  const units = useUnits()
  const rf = useResultFormat()
  const [picked, setPicked] = useState<string | null>(null)
  const [edge, setEdge] = useState('bottom')
  const length = (v: number) => rf.value(units.toDisplay('length', v), 0, false)
  // Walls between the same elevations make a story, named after the level at their top.
  const stories = useMemo(() => {
    const at = levelElevations(levels), out = new Map<string, { value: string; lo: number; hi: number; name?: string }>()
    for (const p of piers) {
      const lo = p.bottom.z, hi = p.top.z, value = storyOf(p)
      if (!out.has(value)) out.set(value, { value, lo, hi, name: levels[at.findIndex((z) => Math.abs(z - hi) <= 1e-4 * (hi - lo))]?.label })
    }
    return [...out.values()].sort((a, b) => b.hi - a.hi || b.lo - a.lo)
  }, [piers, levels])
  const story = stories.find((s) => s.value === picked) ?? stories[stories.length - 1]
  if (!story) return null
  const items = stories.map((s) => ({ value: s.value, label: s.name ?? `${length(s.lo)} – ${length(s.hi)} ${units.active ? units.symbol('length') : ''}`.trim() }))
  return (
    <ResultsSection title="Walls">
      <div className="flex items-center gap-1.5">
        <Select items={items} value={story.value} onValueChange={(v) => setPicked(v)}>
          <SelectTrigger className="h-7 flex-1 text-xs" aria-label="Story"><SelectValue /></SelectTrigger>
          <SelectContent>{items.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
        </Select>
        <Select items={EDGES} value={edge} onValueChange={(v) => { if (v) setEdge(v) }}>
          <SelectTrigger className="h-7 w-24 text-xs" aria-label="Edge"><SelectValue /></SelectTrigger>
          <SelectContent>{EDGES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="max-h-72 overflow-auto">
        <table className="w-full text-[11px] tabular-nums">
          <thead><tr className="text-muted-foreground"><th className="text-left font-normal">Wall</th>{PIER_FORCES.map((h) => <th key={h} className="px-1 text-right font-normal">{h}</th>)}</tr></thead>
          <tbody>{piers.map((p, n) => {
            if (storyOf(p) !== story.value) return null
            const at = PIER_VALUES * n + (edge === 'top' ? 6 : 0)
            return (
              <tr key={p.key} className={`cursor-pointer border-t hover:bg-muted ${p.areas.every((id) => selected.includes(id)) ? 'bg-muted' : ''}`}
                onClick={(e) => useAppStore.getState().setSceneSelection({ nodes: [], elements: p.areas }, e.shiftKey)}>
                <td className="pr-1 whitespace-nowrap">{p.name}</td>
                {PIER_FORCES.map((h, k) => <td key={h} className="px-1 text-right">{values ? rf.value(units.toDisplay(k < 3 ? 'force' : 'moment', values[at + k]), 0, false) : '…'}</td>)}
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      <p className="text-[10px] text-muted-foreground">
        The force the part above applies to the part below{units.active ? ` (${units.symbol('force')}, ${units.symbol('moment')})` : ''}, P tension positive, about the centroid of the wall's edge. Axis 1 is up, 2 along the wall (toward +X, or +Y), 3 square to it.
        Walls with the same label on a story act as one.
      </p>
    </ResultsSection>
  )
}

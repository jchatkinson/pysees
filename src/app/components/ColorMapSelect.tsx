import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { useAppStore } from '@/app/store/useAppStore'
import { COLOR_MAPS, rampCss, type ColorMapId } from '@/app/lib/shellContour'
import { DEFAULT_SCENE_STYLE } from '@/app/lib/sceneStyle'
import { cn } from '@/app/lib/utils'

const items = (Object.keys(COLOR_MAPS) as ColorMapId[]).map((id) => ({ value: id, label: COLOR_MAPS[id].label }))

/** The contour colour map (a scene style setting, `lib/sceneStyle.ts`), each option with its gradient. View › Appearance. */
export function ColorMapSelect({ className }: { className?: string }) {
  const o = useAppStore((s) => s.sceneStyle)
  const set = useAppStore((s) => s.setSceneStyle)
  const value = o.contourMap ?? DEFAULT_SCENE_STYLE.contourMap
  const pick = (v: string | null) => { if (!v) return; const rest = { ...o }; delete rest.contourMap; set(v === DEFAULT_SCENE_STYLE.contourMap ? rest : { ...rest, contourMap: v as ColorMapId }) }
  return (
    <Select items={items} value={value} onValueChange={pick}>
      <SelectTrigger className={cn('h-7 w-full text-xs', className)} aria-label="Contour colours"><SelectValue /></SelectTrigger>
      <SelectContent>{items.map((it) => (
        <SelectItem key={it.value} value={it.value}><span className="inline-block h-2.5 w-12 rounded-sm" style={{ background: rampCss(it.value) }} />{it.label}</SelectItem>
      ))}</SelectContent>
    </Select>
  )
}

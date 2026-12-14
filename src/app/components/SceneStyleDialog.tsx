import { RotateCcw } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Button } from '@/app/components/ui/button'
import { Slider } from '@/app/components/ui/slider'
import { useAppStore } from '@/app/store/useAppStore'
import { applyPreset, DEFAULT_SCENE_STYLE, resolveSceneStyle, SCENE_PRESETS, SCENE_STYLE_GROUPS, UI_THEMES, type SceneColorKey, type SceneOpacityKey, type SceneStyleOverrides, type UiThemeId } from '@/app/lib/sceneStyle'
import { ColorMapSelect } from '@/app/components/ColorMapSelect'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'

const one = (v: number | readonly number[]) => (Array.isArray(v) ? v[0] : v) as number

/** View › Appearance: the viewport's colours, opacities and label size (`lib/sceneStyle.ts`), kept in this browser. */
export function SceneStyleDialog() {
  const open = useAppStore((s) => s.sceneStyleOpen)
  const setOpen = useAppStore((s) => s.setSceneStyleOpen)
  const o = useAppStore((s) => s.sceneStyle)
  const set = useAppStore((s) => s.setSceneStyle)
  const style = resolveSceneStyle(o)
  // A value equal to the default is dropped, so the overrides stay just the changes.
  const setColor = (k: SceneColorKey, v: string | null) => { const colors = { ...o.colors }; if (v === null || v === DEFAULT_SCENE_STYLE.colors[k]) delete colors[k]; else colors[k] = v; set({ ...o, colors }) }
  const setOpacity = (k: SceneOpacityKey, v: number | null) => { const opacities = { ...o.opacities }; if (v === null || v === DEFAULT_SCENE_STYLE.opacities[k]) delete opacities[k]; else opacities[k] = v; set({ ...o, opacities }) }
  const setScale = (key: 'textScale' | 'symbolScale', v: number | null) => { const next: SceneStyleOverrides = { ...o }; if (v === null || v === 1) delete next[key]; else next[key] = v; set(next) }
  const changed = !!(Object.keys(o.colors ?? {}).length || Object.keys(o.opacities ?? {}).length || o.textScale !== undefined || o.symbolScale !== undefined || o.ui || o.contourMap)
  const setUi = (id: UiThemeId) => { const rest = { ...o }; delete rest.ui; set(id === 'light' ? rest : { ...rest, ui: id }) }
  const uiItems = Object.entries(UI_THEMES).map(([value, t]) => ({ value, label: t.label }))
  const reset = (on: boolean, fn: () => void) => (
    <Button variant="ghost" size="icon" className="size-6" aria-label="Reset to default" title="Reset to default" disabled={!on} onClick={fn}><RotateCcw className="size-3" /></Button>
  )
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Appearance</DialogTitle>
          <DialogDescription>The interface theme and the viewport's colours, opacities and sizes. Kept in this browser, not in the project.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[65vh] overflow-y-auto pr-1">
          <section className="mb-3">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Presets</h3>
            <div className="flex flex-wrap gap-1.5">
              {SCENE_PRESETS.map((p) => (
                <button key={p.id} type="button" onClick={() => set(applyPreset(o, p.id))} className="flex items-center gap-1.5 rounded-sm border px-2 py-1 text-xs hover:bg-muted" title={`${p.label}: interface and scene colours`}>
                  <span className="flex overflow-hidden rounded-sm border">{[p.colors.background, p.colors.element, p.colors.load1, p.colors.load2, p.colors.load3].map((c, i) => <span key={i} className="size-3" style={{ background: c }} />)}</span>
                  {p.label}
                </button>
              ))}
            </div>
            <p className="mt-1 text-[11px] text-muted-foreground">A preset sets the interface and every scene colour; opacities and sizes stay as they are.</p>
          </section>
          <section className="mb-3">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Interface</h3>
            <div className="flex items-center gap-3 text-xs">
              <span className="w-36 shrink-0">Theme</span>
              <Select items={uiItems} value={o.ui ?? 'light'} onValueChange={(v) => { if (v) setUi(v as UiThemeId) }}>
                <SelectTrigger size="sm" className="h-7 w-48 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{uiItems.map((it) => <SelectItem key={it.value} value={it.value}>{it.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </section>
          <section className="mb-3">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Contours</h3>
            <div className="flex items-center gap-3 text-xs"><span className="w-36 shrink-0">Colour map</span><ColorMapSelect className="w-64" /></div>
          </section>
          <section className="mb-3">
            <h3 className="mb-1 text-xs font-semibold text-muted-foreground">Sizes</h3>
            {([['textScale', 'Text size', 'labels'], ['symbolScale', 'Symbol size', 'nodes, supports, reactions, springs, nodal load arrows']] as const).map(([k, label, what]) => (
              <div key={k} className="flex items-center gap-3 text-xs" title={`Scales ${what}`}>
                <span className="w-36 shrink-0">{label}</span>
                <Slider className="max-w-56" min={0.5} max={2.5} step={0.05} value={[style[k]]} onValueChange={(v) => setScale(k, one(v))} aria-label={label} />
                <span className="w-10 tabular-nums">{Math.round(style[k] * 100)}%</span>
                {reset(o[k] !== undefined, () => setScale(k, null))}
                <span className="text-muted-foreground">{what}</span>
              </div>
            ))}
          </section>
          {SCENE_STYLE_GROUPS.map((g) => (
            <section key={g.label} className="mb-3">
              <h3 className="mb-1 text-xs font-semibold text-muted-foreground">{g.label}</h3>
              <div className="grid grid-cols-2 gap-x-6 gap-y-0.5 text-xs">
                {g.colors.map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2">
                    <input type="color" className="h-5 w-8 cursor-pointer border bg-transparent p-0" value={style.colors[k]} onChange={(e) => setColor(k, e.target.value)} aria-label={label} />
                    <span className="flex-1">{label}</span>
                    {reset(o.colors?.[k] !== undefined, () => setColor(k, null))}
                  </label>
                ))}
              </div>
              {g.opacities?.map(([k, label]) => (
                <div key={k} className="mt-1 flex items-center gap-3 text-xs">
                  <span className="w-36 shrink-0">{label} opacity</span>
                  <Slider className="max-w-56" min={0} max={1} step={0.01} value={[style.opacities[k]]} onValueChange={(v) => setOpacity(k, one(v))} aria-label={`${label} opacity`} />
                  <span className="w-10 tabular-nums">{Math.round(style.opacities[k] * 100)}%</span>
                  {reset(o.opacities?.[k] !== undefined, () => setOpacity(k, null))}
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className="flex justify-end">
          <Button variant="outline" size="sm" disabled={!changed} onClick={() => set({})}>Reset all</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

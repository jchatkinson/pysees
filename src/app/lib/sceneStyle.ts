import type { ColorMapId } from './shellContour'
/**
 * Every colour, opacity and label size the viewport draws with, in one place. Layers read the resolved style (`useSceneStyle`); the user's
 * changes (View › Appearance, `SceneStyleDialog`) are overrides kept in local storage, an app preference like the keymap, never in a project.
 */
export type SceneColorKey =
  | 'background' | 'groundCell' | 'groundSection' | 'gridlines' | 'storyAbove'
  | 'element' | 'node' | 'selection' | 'shell' | 'support' | 'constraint' | 'springGlyph' | 'analysisMesh' | 'soilSpring' | 'joists'
  | 'deformed' | 'undeformed' | 'shellEdges' | 'positive' | 'negative' | 'diagramOutline' | 'reaction' | 'hardening' | 'flat' | 'softening'
  | 'extrudedReal' | 'extrudedNominal' | 'extrudedShell' | 'tension' | 'compression'
  | 'sectionCut' | 'toolPreview' | 'labelText' | 'labelBox' | 'labelBorder' | 'contourLines'
  | 'load1' | 'load2' | 'load3' | 'load4' | 'load5' | 'load6'
export type SceneOpacityKey = 'shell' | 'diagramFill' | 'loadFill' | 'extruded' | 'sheathing' | 'sectionCutPlane'

export interface SceneStyle {
  colors: Record<SceneColorKey, string>
  opacities: Record<SceneOpacityKey, number>
  /** Multiplies every label in the scene (ids, values, grid bubbles, load and diagram values). */
  textScale: number
  /** Multiplies the pixel-sized symbols: node markers, supports, reactions, spring glyphs, nodal load arrows. */
  symbolScale: number
  /** The contour colour map (`COLOR_MAPS` in `lib/shellContour.ts`): shell results and shell loads. */
  contourMap: ColorMapId
}
/** The user's changes: only what differs from the defaults. */
export interface SceneStyleOverrides { colors?: Partial<Record<SceneColorKey, string>>; opacities?: Partial<Record<SceneOpacityKey, number>>; textScale?: number; symbolScale?: number; contourMap?: ColorMapId
  /** The interface theme (`UI_THEMES` id); absent = light. */
  ui?: UiThemeId }

export const DEFAULT_SCENE_STYLE: SceneStyle = {
  colors: {
    background: '#f8fafc', groundCell: '#d1d5db', groundSection: '#9ca3af', gridlines: '#94a3b8', storyAbove: '#94a3b8',
    element: '#4b5563', node: '#334155', selection: '#2563eb', shell: '#93c5fd', support: '#dc2626', constraint: '#ddd6fe', springGlyph: '#4b5563',
    analysisMesh: '#64748b', soilSpring: '#a16207', joists: '#a16207',
    deformed: '#2563eb', undeformed: '#9ca3af', shellEdges: '#8b95a5', positive: '#2563eb', negative: '#dc2626', diagramOutline: '#334155', reaction: '#16a34a',
    hardening: '#f59e0b', flat: '#dc2626', softening: '#7c3aed',
    extrudedReal: '#64748b', extrudedNominal: '#8b9ab0', extrudedShell: '#94a3b8', tension: '#1d4ed8', compression: '#dc2626',
    sectionCut: '#c026d3', toolPreview: '#2563eb', labelText: '#334155', labelBox: '#ffffff', labelBorder: '#cbd5e1', contourLines: '#1e293b',
    load1: '#2563eb', load2: '#dc2626', load3: '#16a34a', load4: '#d97706', load5: '#7c3aed', load6: '#0891b2',
  },
  opacities: { shell: 0.28, diagramFill: 0.35, loadFill: 0.85, extruded: 0.85, sheathing: 0.35, sectionCutPlane: 0.06 },
  textScale: 1,
  symbolScale: 1,
  contourMap: 'rainbow',
}

/** What the dialog lists, in groups, with labels. */
export const SCENE_STYLE_GROUPS: { label: string; colors: [SceneColorKey, string][]; opacities?: [SceneOpacityKey, string][] }[] = [
  { label: 'Model', colors: [['element', 'Members'], ['node', 'Nodes'], ['selection', 'Selection'], ['shell', 'Shells and areas'], ['support', 'Supports'], ['constraint', 'Constraints'], ['springGlyph', 'Springs'], ['analysisMesh', 'Analysis mesh'], ['soilSpring', 'Soil springs'], ['joists', 'Joists and studs']], opacities: [['shell', 'Shell surfaces']] },
  { label: 'Loads', colors: [['load1', 'Pattern 1'], ['load2', 'Pattern 2'], ['load3', 'Pattern 3'], ['load4', 'Pattern 4'], ['load5', 'Pattern 5'], ['load6', 'Pattern 6']], opacities: [['loadFill', 'Load fill']] },
  { label: 'Results', colors: [['deformed', 'Deformed shape'], ['undeformed', 'Undeformed'], ['shellEdges', 'Shell edges'], ['positive', 'Diagram positive'], ['negative', 'Diagram negative'], ['diagramOutline', 'Diagram outline'], ['reaction', 'Reactions'], ['contourLines', 'Contour lines'], ['tension', 'Member tension'], ['compression', 'Member compression'], ['hardening', 'Hardening (nonlinearity)'], ['flat', 'Flat branch (nonlinearity)'], ['softening', 'Softening (nonlinearity)']], opacities: [['diagramFill', 'Diagram fill']] },
  { label: 'Extruded', colors: [['extrudedReal', 'Fiber sections'], ['extrudedNominal', 'Nominal sections'], ['extrudedShell', 'Slabs and walls']], opacities: [['extruded', 'Solids'], ['sheathing', 'Sheathing']] },
  { label: 'Reference', colors: [['background', 'Background'], ['groundCell', 'Ground grid'], ['groundSection', 'Ground grid major'], ['gridlines', 'Grid lines and levels'], ['storyAbove', 'Story above'], ['sectionCut', 'Section cuts'], ['toolPreview', 'Drawing preview'], ['labelText', 'Label text'], ['labelBox', 'Label background'], ['labelBorder', 'Label border']], opacities: [['sectionCutPlane', 'Section cut plane']] },
]

export function resolveSceneStyle(o: SceneStyleOverrides): SceneStyle {
  return { colors: { ...DEFAULT_SCENE_STYLE.colors, ...o.colors }, opacities: { ...DEFAULT_SCENE_STYLE.opacities, ...o.opacities }, textScale: o.textScale ?? DEFAULT_SCENE_STYLE.textScale, symbolScale: o.symbolScale ?? DEFAULT_SCENE_STYLE.symbolScale, contourMap: o.contourMap ?? DEFAULT_SCENE_STYLE.contourMap }
}

/** A '#rrggbb' colour as 0–1 RGB, for vertex colours. */
export function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export const SCENE_STYLE_KEY = 'pysees.sceneStyle'
export function readSceneStyle(): SceneStyleOverrides {
  try { const v = JSON.parse(localStorage.getItem(SCENE_STYLE_KEY) ?? '{}'); return v && typeof v === 'object' ? migrateExtruded(v) : {} } catch { return {} }
}

/** The dark presets' extruded colours before they were lightened (as saved with a preset): an unedited one moves to the preset's new colour. */
const OLD_EXTRUDED: Partial<Record<UiThemeId, Partial<Record<SceneColorKey, string>>>> = {
  dark: { extrudedReal: '#808080', extrudedNominal: '#5a5a5a', extrudedShell: '#5a5a5a' },
  'solarized-dark': { extrudedReal: '#808080', extrudedNominal: '#5a5a5a', extrudedShell: '#5a5a5a' },
  'one-dark': { extrudedReal: '#7f848e', extrudedNominal: '#5c6370', extrudedShell: '#5c6370' },
}
function migrateExtruded(o: SceneStyleOverrides): SceneStyleOverrides {
  const old = o.ui && OLD_EXTRUDED[o.ui as UiThemeId], colors = o.colors as Partial<Record<SceneColorKey, string>> | undefined
  if (!old || !colors) return o
  const now = SCENE_PRESETS.find((x) => x.id === o.ui)?.colors
  const next = { ...colors }
  for (const [k, v] of Object.entries(old) as [SceneColorKey, string][]) if (next[k]?.toLowerCase() === v && now) next[k] = now[k]
  return { ...o, colors: next }
}

/**
 * Interface themes: shadcn's light or `.dark` tokens, with a theme's background surfaces tinted (page, panels, popovers, muted and sidebar
 * fills, not `--accent`, which is the brand colour here; CSS custom properties set on the page root while the studio is open, `AppShell`). Text, borders, inputs and the primary
 * colour stay the light or dark ones, so a tint never washes out the interface. Tints follow the editor themes they're named after (VS
 * Code's Dark+, Atom's One Dark, Solarized).
 */
export type UiThemeId = 'light' | 'dark' | 'one-dark' | 'solarized-light' | 'solarized-dark'
const surfaces = (bg: string, panel: string, muted: string, accent: string) => ({
  '--background': bg, '--card': panel, '--popover': panel, '--secondary': muted, '--muted': muted, '--sidebar': panel, '--sidebar-accent': accent,
})
export const UI_THEMES: Record<UiThemeId, { label: string; dark: boolean; vars: Record<string, string> }> = {
  light: { label: 'Light', dark: false, vars: {} },
  dark: { label: 'Dark (VS Code)', dark: true, vars: surfaces('#1e1e1e', '#252526', '#2d2d2d', '#2a2d2e') },
  'one-dark': { label: 'One Dark', dark: true, vars: surfaces('#282c34', '#21252b', '#2c313a', '#2c313c') },
  'solarized-light': { label: 'Solarized Light', dark: false, vars: surfaces('#fdf6e3', '#f7f0dc', '#eee8d5', '#ebe4cf') },
  'solarized-dark': { label: 'Solarized Dark', dark: true, vars: surfaces('#002b36', '#073642', '#0a3d4a', '#0e4553') },
}

/** A palette's roles, expanded to every scene colour. */
function palette(p: { bg: string; fg: string; dim: string; faint: string; grid: string; gridMajor: string; surface: string; panel: string; blue: string; red: string; green: string; yellow: string; purple: string; cyan: string; orange: string }): SceneStyle['colors'] {
  return {
    background: p.bg, groundCell: p.grid, groundSection: p.gridMajor, gridlines: p.dim, storyAbove: p.faint,
    element: p.fg, node: p.fg, selection: p.blue, shell: p.surface, support: p.red, constraint: p.purple, springGlyph: p.fg, analysisMesh: p.dim, soilSpring: p.orange, joists: p.orange,
    deformed: p.cyan, undeformed: p.faint, shellEdges: p.faint, positive: p.blue, negative: p.red, diagramOutline: p.fg, reaction: p.green,
    hardening: p.yellow, flat: p.red, softening: p.purple,
    // Lit solids: a shade lighter than linework so faces in shadow still stand off the background.
    extrudedReal: p.fg, extrudedNominal: p.dim, extrudedShell: p.dim, tension: p.blue, compression: p.red,
    sectionCut: p.purple, toolPreview: p.cyan, labelText: p.fg, labelBox: p.panel, labelBorder: p.faint, contourLines: '#111111',
    load1: p.blue, load2: p.red, load3: p.green, load4: p.yellow, load5: p.purple, load6: p.cyan,
  }
}

/** The Dark preset's scene colours (VS Code Dark+), also under Solarized Dark's backgrounds. */
const DARK_COLORS = palette({ bg: '#1e1e1e', fg: '#d4d4d4', dim: '#808080', faint: '#5a5a5a', grid: '#2a2a2a', gridMajor: '#3a3a3a', surface: '#264f78', panel: '#252526', blue: '#569cd6', red: '#f44747', green: '#6a9955', yellow: '#dcdcaa', purple: '#c586c0', cyan: '#4fc1ff', orange: '#ce9178' })

/** Presets: an interface theme and a full set of scene colours (opacities and sizes stay as the user has them). */
export const SCENE_PRESETS: { id: UiThemeId; label: string; colors: SceneStyle['colors'] }[] = [
  { id: 'light', label: 'Light', colors: DEFAULT_SCENE_STYLE.colors },
  { id: 'dark', label: 'Dark (VS Code)', colors: DARK_COLORS },
  { id: 'one-dark', label: 'One Dark', colors: palette({ bg: '#282c34', fg: '#abb2bf', dim: '#7f848e', faint: '#5c6370', grid: '#30353f', gridMajor: '#3e4451', surface: '#3b5070', panel: '#21252b', blue: '#61afef', red: '#e06c75', green: '#98c379', yellow: '#e5c07b', purple: '#c678dd', cyan: '#56b6c2', orange: '#d19a66' }) },
  // Solarized tints the backgrounds only: the Light or Dark preset's linework and text on solarized base colours.
  { id: 'solarized-light', label: 'Solarized Light', colors: { ...DEFAULT_SCENE_STYLE.colors, background: '#fdf6e3', groundCell: '#eee8d5', groundSection: '#ddd6c1', labelBox: '#fdf6e3' } },
  { id: 'solarized-dark', label: 'Solarized Dark', colors: { ...DARK_COLORS, background: '#002b36', groundCell: '#073642', groundSection: '#0e4553', shell: '#1d5a7a', labelBox: '#073642' } },
]
/** The overrides a preset sets: its colours (as changes from the defaults) and interface, keeping the user's opacities and sizes. */
export function applyPreset(o: SceneStyleOverrides, id: UiThemeId): SceneStyleOverrides {
  const p = SCENE_PRESETS.find((x) => x.id === id)!
  const colors = Object.fromEntries(Object.entries(p.colors).filter(([k, v]) => v !== DEFAULT_SCENE_STYLE.colors[k as SceneColorKey]))
  const rest = { ...o }; delete rest.ui
  return { ...rest, colors, ...(id === 'light' ? {} : { ui: id }) }
}

import { describe, expect, it } from 'vitest'
import { chordOf, chordScope, formatChord, normalizeChord, RESERVED_CHORDS } from '@/app/lib/hotkeys'
import { COMMANDS, CUSTOM_PARTS, RIBBON_TABS, type CommandId } from './commands'
import { chordMap, KEY_TIPS, keyTipPath, tabItems, type UserKeymap } from './keymap'

const ids = Object.keys(COMMANDS) as CommandId[]

describe('keyboard coverage', () => {
  it('every ribbon item, custom controls included, has a key tip on its tab', () => {
    for (const t of RIBBON_TABS) {
      const tips = KEY_TIPS.find((x) => x.tab === t.id)!
      for (const it of tabItems(t.groups)) expect(tips.items.get(it.id), `${t.label} › ${it.label}`).toBeTruthy()
    }
    for (const parts of Object.values(CUSTOM_PARTS)) for (const p of parts) if (!(p.id in COMMANDS)) expect(p.id).toMatch(/^[a-zA-Z]+\.[a-z]+$/)
  })

  it('key tips are unique and prefix-free within a tab, and tab letters are unique', () => {
    expect(new Set(KEY_TIPS.map((t) => t.letter)).size).toBe(KEY_TIPS.length)
    for (const t of KEY_TIPS) {
      const tips = [...t.items.values()]
      expect(new Set(tips).size, t.tab).toBe(tips.length)
      for (const a of tips) for (const b of tips) if (a !== b) expect(b.startsWith(a), `${t.tab}: ${a} / ${b}`).toBe(false)
    }
    expect(keyTipPath('editCopy')).toBe('Alt E C')
  })

  it('default shortcuts are canonical, unique and not reserved by the browser', () => {
    const map = chordMap({})
    for (const [chord, owners] of map) {
      expect(owners, `${chord} is bound to ${owners.join(', ')}`).toHaveLength(1)
      expect(normalizeChord(chord)).toBe(chord)
      expect(RESERVED_CHORDS.has(chord), chord).toBe(false)
    }
    for (const id of ids) for (const hk of COMMANDS[id].hotkey ?? []) expect(normalizeChord(hk), id).toBe(hk)
  })

  it('a user keymap overrides, unbinds and can conflict', () => {
    const user: UserKeymap = { editMove: ['shift+c'], fit: [] }
    const map = chordMap(user)
    expect(map.get('shift+c')).toEqual(['editMove', 'editCopy'])
    expect(map.has('f')).toBe(false)
  })

  it('the frequent commands have shortcuts', () => {
    const want: CommandId[] = ['undo', 'redo', 'repeatLast', 'fileNew', 'fileOpen', 'fileSave', 'fileImport', 'fileExportTcl', 'toolSelect', 'toolFrame', 'toolBeam', 'toolColumn', 'toolShell', 'toolArea', 'toolStudWall', 'toolFloor', 'toolSupport',
      'editMove', 'editCopy', 'editMirror', 'editDivide', 'editMerge', 'selectAll', 'selectInvert', 'selectPrevious', 'clearSelection', 'view3d', 'viewPlan', 'viewElevation', 'viewNext', 'viewPrev',
      'runAnalysis', 'clearResults', 'resultDeformed', 'resultAxial', 'resultShear', 'resultMoment', 'isolate', 'showAll', 'palette', 'shortcuts']
    for (const id of want) expect(COMMANDS[id].hotkey?.length, id).toBeTruthy()
  })
})

describe('chords', () => {
  it('match by physical key and keep modifiers in one order', () => {
    expect(chordOf({ code: 'KeyZ', key: 'Z', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true }, false)).toBe('mod+shift+z')
    expect(chordOf({ code: 'KeyI', key: 'ˆ', ctrlKey: false, metaKey: false, altKey: true, shiftKey: false }, true)).toBe('alt+i')
    expect(chordOf({ code: 'Equal', key: '+', ctrlKey: false, metaKey: false, altKey: false, shiftKey: true }, false)).toBe('shift+=')
    expect(chordOf({ code: 'PageUp', key: 'PageUp', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, false)).toBe('pageup')
    expect(normalizeChord('shift+mod+Z')).toBe('mod+shift+z')
  })

  it('letters are viewport keys, mod and named keys are global', () => {
    expect(chordScope('m')).toBe('viewport')
    expect(chordScope('shift+c')).toBe('viewport')
    expect(chordScope('mod+s')).toBe('global')
    expect(chordScope('f5')).toBe('global')
    expect(chordScope('delete')).toBe('global')
  })

  it('format for each platform', () => {
    expect(formatChord('mod+shift+z', false)).toBe('Ctrl+Shift+Z')
    expect(formatChord('mod+shift+z', true)).toBe('⌘⇧Z')
    expect(formatChord('pageup', false)).toBe('Pageup')
  })
})

/** A load case's type, for generating code combinations: dead, live, snow, wind, earthquake, or none (left out of generated ones). */
export type LoadType = 'D' | 'L' | 'S' | 'W' | 'E' | '-'
export const LOAD_TYPES: { value: LoadType; label: string }[] = [
  { value: 'D', label: 'Dead' }, { value: 'L', label: 'Live' }, { value: 'S', label: 'Snow' }, { value: 'W', label: 'Wind' }, { value: 'E', label: 'Earthquake' }, { value: '-', label: 'Other' },
]

/** A load combination: Σ factor × each case's change over its stage. Cases are keyed by stage id (`static-load`, `static-load-2`, ...). */
export interface LoadCombo { id: number; name: string; factors: Record<string, number> }
/** The max and min, value by value, of several combinations. */
export interface LoadEnvelope { id: number; name: string; combos: number[] }

/** Combinations and envelopes: authored, saved in the project (`report` directive), combined from stored results; never part of the model. */
export interface ComboSet {
  combos: LoadCombo[]
  envelopes: LoadEnvelope[]
  /** Each case's load type by stage id (set in the dialog, guessed from pattern names otherwise). */
  caseTypes: Record<string, LoadType>
  nextId: number
}

export const EMPTY_COMBO_SET: ComboSet = { combos: [], envelopes: [], caseTypes: {}, nextId: 1 }

/** What the result views show instead of a case's steps: a combination (`c<id>`; `c<id>:max` / `c<id>:min` when it holds a response
 * spectrum case, added and subtracted), one side of an envelope (`e<id>:max` / `e<id>:min`), or a response spectrum case's modes combined
 * (`r:<stage id>`). */
export type ComboPick = { kind: 'combo'; combo: LoadCombo; side?: 'max' | 'min' } | { kind: 'envelope'; envelope: LoadEnvelope; side: 'max' | 'min'; combos: LoadCombo[] } | { kind: 'spectrum'; stageId: string }

export function resolveComboPick(key: string | null, set: ComboSet): ComboPick | null {
  if (!key) return null
  if (key.startsWith('r:')) return { kind: 'spectrum', stageId: key.slice(2) }
  const c = /^c(\d+)(?::(max|min))?$/.exec(key)
  if (c) { const combo = set.combos.find((x) => x.id === Number(c[1])); return combo ? { kind: 'combo', combo, ...(c[2] ? { side: c[2] as 'max' | 'min' } : {}) } : null }
  const e = /^e(\d+):(max|min)$/.exec(key)
  const envelope = e ? set.envelopes.find((x) => x.id === Number(e[1])) : undefined
  if (!e || !envelope) return null
  const combos = envelope.combos.map((id) => set.combos.find((x) => x.id === id)).filter((x): x is LoadCombo => !!x)
  return combos.length ? { kind: 'envelope', envelope, side: e[2] as 'max' | 'min', combos } : null
}

export const comboLabel = (pick: ComboPick) => (pick.kind === 'spectrum' ? `${pick.stageId} (modes combined)` : pick.kind === 'combo' ? `${pick.combo.name}${pick.side ? ` (${pick.side})` : ''}` : `${pick.envelope.name} (${pick.side})`)

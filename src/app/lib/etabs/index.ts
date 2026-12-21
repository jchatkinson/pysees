import type { ModelWrite } from '@/app/lib/modelWrite'
import type { ImportResult } from '@/app/lib/scriptImport/types'
import type { Model } from '@/app/types/model'
import { buildE2k, type E2kBuildOptions } from '@/app/lib/etabs/build'
import { isE2k, parseE2k } from '@/app/lib/etabs/parse'

export { isE2k }

/** Every entity of a model as writes (what `project.init` replays). */
export function modelWrites(m: Model): ModelWrite[] {
  return [
    ...[...m.nodes.values()].map((entity): ModelWrite => ({ kind: 'node', entity })),
    ...[...m.masses.values()].map((entity): ModelWrite => ({ kind: 'mass', entity })),
    ...[...m.materials.values()].map((entity): ModelWrite => ({ kind: 'material', entity })),
    ...[...m.sections.values()].map((entity): ModelWrite => ({ kind: 'section', entity })),
    ...[...m.geomTransfs.values()].map((entity): ModelWrite => ({ kind: 'geomTransf', entity })),
    ...[...m.elements.values()].map((entity): ModelWrite => ({ kind: 'element', entity })),
    ...[...m.fixes.values()].map((entity): ModelWrite => ({ kind: 'fix', entity })),
    ...[...m.mpConstraints.values()].map((entity): ModelWrite => ({ kind: 'mpConstraint', entity })),
    ...[...m.timeSeries.values()].map((entity): ModelWrite => ({ kind: 'timeSeries', entity })),
    ...[...m.patterns.values()].map((entity): ModelWrite => ({ kind: 'pattern', entity })),
  ]
}

/**
 * Imports an ETABS text model (`.e2k`): the model with its levels, gridlines, load patterns, mass source, analysis cases and load
 * combinations. Diagnostics carry the file's line numbers. `docs/etabs-import-plan.md`.
 */
export function importE2k(text: string, opts: E2kBuildOptions = {}): ImportResult {
  const parsed = parseE2k(text)
  const b = buildE2k(parsed, opts)
  const m = b.model
  const areas = [...m.elements.values()].filter((e) => e.eleType === 'area')
  const counts: Record<string, number> = {
    Levels: b.levels.length, Gridlines: b.gridlines.length, Nodes: m.nodes.size, Walls: areas.filter((e) => !isFloor(m, e.nodes)).length,
    Floors: areas.filter((e) => isFloor(m, e.nodes)).length, Members: m.elements.size - areas.length, 'Load patterns': m.patterns.size,
    'Analysis blocks': b.analysisCommands.length - 1, Combinations: b.comboSet.combos.length,
  }
  for (const k of Object.keys(counts)) if (!counts[k]) delete counts[k]
  return {
    language: 'etabs', ndm: 3, ndf: 6, writes: modelWrites(m), model: m, diagnostics: b.diagnostics, counts,
    ...(b.units ? { units: b.units } : {}), analysisCommands: b.analysisCommands, gridlines: b.gridlines, levels: b.levels,
    ...(m.massSource ? { massSource: m.massSource } : {}), comboSet: b.comboSet, source: { program: parsed.program, version: parsed.version },
  }
}

const isFloor = (m: Model, nodes: number[]) => { const z = nodes.map((n) => m.nodes.get(n)?.coords[2] ?? 0); return Math.max(...z) - Math.min(...z) < 1e-9 }

import type { ElementEntity, Model, PatternEntity } from '@/app/types/model'
import { isShell } from '@/app/lib/commands/tables'
import { canonicalNormal, cross, dot, isArea, isDiaphragmOnly, len, newell, sub, unit, v3, type AreaArgs } from '@/app/lib/areas'
import { withAutoMesh, frameMesh } from '@/app/lib/autoMesh'
import { mergeTolerance } from '@/app/lib/editor/draw'

/**
 * Hand-meshed shells merged into one area object: coplanar, one section, together one region (any openings become the area's). The
 * outline runs through the boundary nodes (straight-through ones dropped unless another element uses them); the mesh size is the
 * shells' longest side. An element load must cover all of them or none (it moves to the area).
 */
export function mergeIntoArea(model: Model, ids: number[]): { model: Model; id: number } | { error: string } {
  const shells = ids.map((id) => model.elements.get(id)).filter((e) => !!e && isShell(e.eleType))
  if (shells.length < 1) return { error: 'Select shells first.' }
  const sec = shells[0]!.args.secTag
  if (shells.some((e) => e!.args.secTag !== sec)) return { error: 'The shells must share one section.' }
  const at = (n: number) => v3(model.nodes.get(n)!.coords), tol = mergeTolerance(model) * 10
  const n = canonicalNormal(unit(newell(shells[0]!.nodes.map(at)))), d = dot(n, at(shells[0]!.nodes[0]))
  if (shells.some((e) => e!.nodes.some((x) => Math.abs(dot(n, at(x)) - d) > tol))) return { error: 'The shells must lie in one plane.' }
  // Boundary edges: used by one shell only, kept in that shell's direction (consistent windings chain into loops).
  const count = new Map<string, number>(), dirOf = new Map<string, [number, number]>()
  const flip = shells.some((e) => dot(newell(e!.nodes.map(at)), n) < 0) && shells.some((e) => dot(newell(e!.nodes.map(at)), n) > 0)
  if (flip) return { error: 'The shells must all face the same way.' }
  for (const e of shells) e!.nodes.forEach((a, k) => { const b = e!.nodes[(k + 1) % e!.nodes.length], key = a < b ? `${a},${b}` : `${b},${a}`; count.set(key, (count.get(key) ?? 0) + 1); dirOf.set(key, [a, b]) })
  const next = new Map<number, number[]>()
  for (const [key, c] of count) if (c === 1) { const [a, b] = dirOf.get(key)!; next.set(a, [...(next.get(a) ?? []), b]) }
  if ([...next.values()].some((v) => v.length !== 1)) return { error: 'The shells must form one region without touching corners.' }
  const loops: number[][] = [], left = new Set(next.keys())
  while (left.size) {
    const start = left.values().next().value as number, loop = [start]
    left.delete(start)
    for (let x = next.get(start)![0]; x !== start; x = next.get(x)![0]) { if (!left.has(x)) return { error: 'The shells must form one region.' }; loop.push(x); left.delete(x) }
    loops.push(loop)
  }
  // The outer loop has the largest area and winds with the shells; the others are openings.
  const signed = (loop: number[]) => dot(newell(loop.map(at)), n)
  loops.sort((a, b) => Math.abs(signed(b)) - Math.abs(signed(a)))
  if (signed(loops[0]) * dot(newell(shells[0]!.nodes.map(at)), n) < 0) return { error: 'The shells must form one region.' }
  const total = shells.reduce((s, e) => s + len(newell(e!.nodes.map(at))) / 2, 0), holes = loops.slice(1).reduce((s, l) => s + Math.abs(signed(l)) / 2, 0)
  if (Math.abs(Math.abs(signed(loops[0])) / 2 - holes - total) > 1e-6 * total) return { error: 'The shells must form one region (they overlap or leave gaps).' }
  const merged = new Set(shells.map((e) => e!.id))
  const usedElsewhere = new Set([...model.elements.values()].filter((e) => !merged.has(e.id)).flatMap((e) => e.nodes))
  const simplify = (loop: number[]) => loop.filter((x, k) => {
    if (usedElsewhere.has(x) || model.fixes.has(x)) return true
    const a = at(loop[(k + loop.length - 1) % loop.length]), b = at(loop[(k + 1) % loop.length]), p = at(x)
    return len(cross(sub(p, a), sub(b, p))) > 1e-9 * len(sub(b, a)) ** 2
  })
  const [outline, ...openings] = loops.map(simplify)
  // Loads on the shells: each must list all of them (it moves to the area, which takes the lowest shell id).
  const id = Math.min(...merged)
  let patterns: Map<number, PatternEntity> = model.patterns
  for (const p of model.patterns.values()) {
    let changed = false
    const children = p.children.map((c) => {
      const tags = c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) ? (c.args.eleTags as number[]) : null
      if (!tags || !tags.some((t) => merged.has(t))) return c
      changed = true
      return { ...c, args: { ...c.args, eleTags: [...tags.filter((t) => !merged.has(t)), id] } }
    })
    const partial = p.children.some((c) => c.kind === 'eleLoad' && Array.isArray(c.args.eleTags) && (c.args.eleTags as number[]).some((t) => merged.has(t)) && ![...merged].every((m) => (c.args.eleTags as number[]).includes(m)))
    if (partial) return { error: `A load in pattern ${p.name ?? p.id} covers only some of the shells.` }
    if (changed) { patterns = new Map(patterns); patterns.set(p.id, { ...p, children }) }
  }
  // Hand-drawn DKGT triangles stay DKGT; otherwise (ASDShellT3, or quads only) the default.
  const tris = shells.filter((e) => e!.nodes.length === 3)
  const size = Math.max(...shells.flatMap((e) => e!.nodes.map((a, k) => len(sub(at(e!.nodes[(k + 1) % e!.nodes.length]), at(a))))))
  const args: AreaArgs = { secTag: Number(sec), meshSize: Number(size.toPrecision(6)), shellType: shells.every((e) => e!.nodes.length === 3) ? 'tri' : 'quad', ...(tris.length && tris.every((e) => e!.eleType === 'ShellDKGT') ? { triElement: 'ShellDKGT' as const } : {}), ...(openings.length ? { openings: openings.map((o) => o.length) } : {}) }
  const { secTag: _s, ...extra } = shells[0]!.args
  void _s
  const elements = new Map([...model.elements].filter(([eid]) => !merged.has(eid)))
  elements.set(id, { id, eleType: 'area', nodes: [outline, ...openings].flat(), args: { ...extra, ...args } as unknown as Record<string, unknown> })
  // Nodes only the merged shells used go (the area would mesh through them): unless supported, with mass, loaded or constrained.
  const keep = new Set([...elements.values()].flatMap((e) => e.nodes))
  for (const p of patterns.values()) for (const c of p.children) if (c.kind === 'load' || c.kind === 'sp' || c.kind === 'diaphragmLoad') keep.add(Number(c.args.nodeTag))
  for (const mp of model.mpConstraints.values()) for (const [k, v] of Object.entries(mp.args)) if (/node/i.test(k)) for (const x of [v].flat()) keep.add(Number(x))
  const inShells = new Set(shells.flatMap((e) => e!.nodes))
  const nodes = new Map([...model.nodes].filter(([nid]) => keep.has(nid) || !inShells.has(nid) || model.fixes.has(nid) || model.masses.has(nid)))
  return { model: { ...model, nodes, elements, patterns }, id }
}

/** Areas turned into the shells they mesh into (hand-meshed from now on), members they split split for good. Other areas stay areas. */
export function explodeAreas(model: Model, ids: number[]): { model: Model; elements: number[] } {
  const chosen = new Set(ids.filter((id) => { const e = model.elements.get(id); return !!e && isArea(e.eleType) && !isDiaphragmOnly(e) }))
  if (!chosen.size) return { model, elements: [] }
  // Mesh only the chosen areas, with the members' own auto mesh off (put back on their pieces afterwards).
  const others = [...model.elements.values()].filter((e) => (isArea(e.eleType) && !chosen.has(e.id)) || frameMesh(e))
  const bare = new Map(model.elements)
  for (const e of others) if (isArea(e.eleType)) bare.delete(e.id); else { const { autoMesh: _a, ...rest } = e.args; void _a; bare.set(e.id, { ...e, args: rest }) }
  const meshed = withAutoMesh({ ...model, elements: bare })
  const elements = new Map<number, ElementEntity>()
  const made: number[] = []
  for (const e of meshed.model.elements.values()) {
    const owner = typeof e.args.meshOf === 'number' ? e.args.meshOf : e.id
    const { meshOf: _m, ...args } = e.args
    void _m
    const original = model.elements.get(owner)
    elements.set(e.id, { ...e, args: original && frameMesh(original) ? { ...args, autoMesh: original.args.autoMesh } : args })
    if (chosen.has(owner)) made.push(e.id)
  }
  for (const e of others) if (isArea(e.eleType)) elements.set(e.id, e)
  return { model: { ...meshed.model, elements }, elements: made }
}

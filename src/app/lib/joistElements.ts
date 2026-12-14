import type { ElementEntity, Model } from '@/app/types/model'
import { floorFrame, isJoistFloor, joistFloorArgs, joistSection } from '@/app/lib/floors'
import { floorCheckInput, withJoistFloors } from '@/app/lib/joistFloors'
import { isStudWall, studWallArgs } from '@/app/lib/studWalls'
import { carapaceWasmSync } from '@/app/lib/carapace/wasm'

/**
 * Joist floors written out as their joists, for an OpenSees export (OpenSees has no joist floor element; never stored). Every floor is
 * framed as Carapace's `JoistFloor` frames it in Elements mode, whatever its own mode: the analysis model of `withJoistFloors` (support
 * lines, beams split where joists cross them, standing nodes where walls stand on joists), then Carapace's `joistFloorFraming` for the
 * joists themselves: per piece its chains (split at hinges), each station's plan point and what it bears on, each segment's load per
 * unit pressure. Each segment becomes an elastic beam-column at the joist's section. A station on a support is tied in translation
 * (`equalDOF` 1 2 3) to the support line's node there: a beam's (split there already), or a wall's top-plate node (a top station added
 * between studs when there is none, its load reaching the studs either side by the lever rule; a wall whose plate has no EI is tied to
 * its nearest top node instead, with a warning). Carapace averages a joist's bearing over its width; a tie bears at a point, so wall
 * totals agree and the stud loads next to a joist differ a little. A station where a wall stands is the standing node itself. A joist
 * is held in plan by its supports (so it also ties them together along its axis, as a real joist does; no rigid diaphragm or fixes:
 * OpenSees' Transformation handler takes one constraint per constrained node) and in torsion by a fix about its axis; a skewed joist's
 * torsion is no global DOF, so each chain gets one short arm across it at its first support, its tip tied vertically to the same support. The floor element stays (Carapace-only, not written), carrying `joistLoads` (its joists'
 * load per unit pressure, grouped: `encode` writes a floor load as `beamUniform` loads on them). Generated elements carry `args.joistOf`
 * (the floor id) and a label; arms also `joistArm`.
 */
export interface JoistElements { model: Model; problems: { severity: 'error' | 'warning'; message: string }[]; joists: number[] }
/** A floor's joists with the same load per unit pressure `q` (downward force per length). */
export interface JoistLoadGroup { eleTags: number[]; q: number }

const cache = new WeakMap<Model, JoistElements>()
type P2 = [number, number]

export const isGeneratedJoist = (e: ElementEntity) => typeof e.args.joistOf === 'number'
export const floorJoistLoads = (e: ElementEntity | undefined): JoistLoadGroup[] | undefined => (Array.isArray(e?.args.joistLoads) ? (e.args.joistLoads as JoistLoadGroup[]) : undefined)

export function withJoistElements(model: Model): JoistElements {
  const hit = cache.get(model)
  if (hit) return hit
  const out: JoistElements = { model, problems: [], joists: [] }
  if (![...model.elements.values()].some((e) => isJoistFloor(e.eleType))) { cache.set(model, out); return out }
  // Every floor framed as Elements: supports settle under it and walls can stand on it, as they would on real joists.
  const asElements = new Map([...model.elements].map(([id, e]) => [id, isJoistFloor(e.eleType) ? { ...e, args: { ...e.args, joists: 'elements' } } : e]))
  const jf = withJoistFloors({ ...model, elements: asElements }), base = jf.model
  out.problems.push(...jf.problems)
  const nodes = new Map(base.nodes), elements = new Map(base.elements), fixes = new Map(base.fixes), mps = new Map(base.mpConstraints), transfs = new Map(base.geomTransfs)
  const nextIds = { ...base.nextIds }
  let transfTag = [...transfs.values()].find((t) => t.transfType === 'Linear' && Array.isArray(t.args.vecxz) && (t.args.vecxz as number[]).map(Number).join() === '0,0,1')?.id
  const problem = (severity: 'error' | 'warning', message: string) => out.problems.push({ severity, message })

  for (const row of jf.floors) {
    const floor = elements.get(row.floor)!, a = joistFloorArgs(floor.args), ctx = `Joist floor ${floor.id}${a.label ? ` (${a.label})` : ''}`
    const f = floorFrame(base, floor)!, size = joistSection(base, a)!
    let pieces: { t: number; chains: { s: number[]; xy: P2[]; bears: number[][]; standing: (number | null | undefined)[]; q: number[] }[] }[]
    try { pieces = carapaceWasmSync().joistFloorFraming(floorCheckInput(row, base.nodes)).pieces }
    catch (e) { problem('error', `${ctx}: ${(e as { reason?: string }).reason ?? String(e)}`); continue }
    const alongX = Math.abs(f.d[0]) > 1 - 1e-9, alongY = Math.abs(f.d[1]) > 1 - 1e-9, skew = !alongX && !alongY
    // Held: torsion (rotation about the joist; by an arm per chain when skewed). In plan by the ties at its supports.
    const held = skew ? [] : [alongX ? 4 : 5]
    // An equivalent rectangle b × d with E = EA / bd and Iy = EI / E: exact EA and EI for lumber and typed sections alike.
    const { b, d } = size, E = size.ea / (b * d)
    if (!(E > 0) || !(size.ei > 0)) { problem('error', `${ctx}: the joist section has no E`); continue }
    if (transfTag === undefined) { transfTag = nextIds.geomTransf++; transfs.set(transfTag, { id: transfTag, transfType: 'Linear', args: { transfTag, vecxz: [0, 0, 1] } }) }
    // Local z is up (vecxz = Z), so gravity bends about local y: Iy is the joist's strong axis.
    const section = { A: b * d, E, G: E / 16, J: (Math.max(b, d) * Math.min(b, d) ** 3 / 3) * (1 - 0.63 * Math.min(b, d) / Math.max(b, d)), Iy: size.ei / E, Iz: d * b ** 3 / 12, transfTag }
    const extent = Math.max(...f.st.flatMap((p) => p).map(Math.abs), 1), tol = 1e-6 * extent
    const byQ = new Map<number, number[]>(), lines = row.supports.map((l) => [...l])
    let offStud = 0, farthest = 0
    const hold = (id: number) => { if (held.length) fixes.set(id, { nodeId: id, dofs: [...new Set([...(fixes.get(id)?.dofs ?? []), ...held])].sort() }) }
    const tie = (r: number, c: number, dofs: number[]) => { const id = nextIds.mpConstraint++; mps.set(id, { id, kind: 'equalDOF', args: { rNodeTag: r, cNodeTag: c, dofs } }) }
    // The node a joist bears on at plan point `p` of support line `li`: the line's node there, else (a wall) a top station made there.
    const supportNode = (li: number, p: P2): number => {
      const line = lines[li], at = (id: number) => { const c = nodes.get(id)!.coords; return Math.hypot(c[0] - p[0], (c[1] ?? 0) - p[1]) }
      let best = line[0]
      for (const id of line) if (at(id) < at(best)) best = id
      const off = at(best), wall = elements.get(row.bearers[li])
      if (off <= tol) return best
      const lay = wall && isStudWall(wall.eleType) ? studWallArgs(wall.args).layout : undefined
      if (!wall || !lay || !(lay.topDistribution === 'beam' || (lay.topEi ?? 0) > 0)) { offStud++; farthest = Math.max(farthest, off); return best }
      const p3 = nodes.get(wall.nodes[3])!.coords, p2 = nodes.get(wall.nodes[2])!.coords, L = Math.hypot(p2[0] - p3[0], (p2[1] ?? 0) - (p3[1] ?? 0))
      const x = ((p[0] - p3[0]) * (p2[0] - p3[0]) + (p[1] - (p3[1] ?? 0)) * ((p2[1] ?? 0) - (p3[1] ?? 0))) / L, u = x / L, id = nextIds.node++
      nodes.set(id, { id, coords: p3.map((v, k) => Number((v + ((p2[k] ?? 0) - v) * u).toPrecision(12))) })
      const st = studWallArgs(wall.args).stations ?? []
      elements.set(wall.id, { ...wall, nodes: [...wall.nodes, id], args: { ...wall.args, stations: [...st, { chord: 'top', x: Number(x.toPrecision(12)) }] } })
      // Held in plan as its nearest top node is (its X/Y supports and rigid diaphragm).
      const plan = (fixes.get(best)?.dofs ?? []).filter((v) => v === 1 || v === 2)
      if (plan.length) fixes.set(id, { nodeId: id, dofs: plan })
      for (const c of mps.values()) {
        const cs = (c.args.cNodeTags as number[] | undefined) ?? []
        if (c.kind === 'rigidDiaphragm' && (cs.includes(best) || Number(c.args.rNodeTag) === best)) mps.set(c.id, { ...c, args: { ...c.args, cNodeTags: [...cs, id] } })
      }
      lines[li] = [...line, id] // a later joist at the same point finds it
      return id
    }
    pieces.forEach((piece, k) => {
      const label = `${ctx} joist ${k + 1}`
      for (const chain of piece.chains) {
        let armed = false
        const ids = chain.s.map((_, i) => {
          const sn = chain.standing[i]
          if (sn !== null && sn !== undefined) { const id = row.standing[sn]; hold(id); return id }
          const id = nextIds.node++
          nodes.set(id, { id, coords: [chain.xy[i][0], chain.xy[i][1], f.z] }); hold(id)
          return id
        })
        ids.forEach((id, i) => {
          if (i > 0) {
            const e = nextIds.element++
            elements.set(e, { id: e, eleType: 'ElasticBeamColumn', nodes: [ids[i - 1], id], args: { ...section, joistOf: floor.id, label } })
            out.joists.push(e)
            const q = chain.q[i - 1]
            if (q > 0) byQ.set(q, [...(byQ.get(q) ?? []), e])
          }
          if (!chain.bears[i].length) return
          const r = supportNode(chain.bears[i][0], chain.xy[i])
          tie(r, id, [1, 2, 3])
          if (skew && !armed) {
            // A skewed chain's torsion arm: across the joist from this node, its tip tied vertically to the same support.
            armed = true
            const tip = nextIds.node++, e = nextIds.element++, len = 0.1 * a.spacing, c = nodes.get(id)!.coords
            nodes.set(tip, { id: tip, coords: [c[0] + f.n[0] * len, c[1] + f.n[1] * len, f.z] })
            elements.set(e, { id: e, eleType: 'ElasticBeamColumn', nodes: [id, tip], args: { ...section, joistOf: floor.id, joistArm: true, label: `${label} torsion arm` } })
            tie(r, tip, [3])
          }
        })
      }
    })
    elements.set(floor.id, { ...elements.get(floor.id)!, args: { ...elements.get(floor.id)!.args, joistLoads: [...byQ].map(([q, eleTags]) => ({ eleTags, q })) } })
    if (offStud) problem('warning', `${ctx}: ${offStud} joist bearing${offStud > 1 ? 's' : ''} fall between studs on walls whose top plate has no EI and ${offStud > 1 ? 'are' : 'is'} tied to the nearest top-plate node (up to ${Number(farthest.toPrecision(3))} away); give the walls lumber framing or align the joists with the studs`)
  }
  // Nodes joining an existing rigid diaphragm go in a diaphragm of their own on the same master, so the authored one stays as it was (a
  // saved project restores it as written).
  for (const [id, c] of mps) {
    const was = model.mpConstraints.get(id)
    if (!was || c.kind !== 'rigidDiaphragm') continue
    const before = new Set((was.args.cNodeTags as number[] | undefined) ?? []), added = ((c.args.cNodeTags as number[] | undefined) ?? []).filter((n) => !before.has(n))
    if (!added.length) continue
    mps.set(id, was)
    const extra = nextIds.mpConstraint++
    mps.set(extra, { ...c, id: extra, args: { ...c.args, cNodeTags: added } })
  }
  out.model = { ...base, nodes, elements, fixes, mpConstraints: mps, geomTransfs: transfs, nextIds }
  cache.set(model, out)
  return out
}

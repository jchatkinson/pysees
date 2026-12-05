import type { RunLayout } from '@/app/lib/resultsStorage/stepFrames'
import type { NodeLabel } from './displayBuffers'
import { armDisplacement, flexibleEnds, releasedRotations } from '@/app/lib/memberEnds'
import { segmentsFor, spanEnds, type SceneIndex } from './sceneIndex'

/** Per-node displacement read from a step row. `rot` holds `[rx, ry, rz]` per node (a 2D model only has rz), NaN where not recorded. */
export interface NodeDisplacements {
  disp: Float32Array
  rot: Float32Array
}

export function createNodeDisplacements(nodeCount: number): NodeDisplacements {
  return { disp: new Float32Array(nodeCount * 3), rot: new Float32Array(nodeCount * 3).fill(NaN) }
}

/** Pull every node's displacements and rotations out of a step row. Nodes without a displacement recorder get zeros / NaN rotations. */
export function readNodeDisplacements(index: SceneIndex, layout: RunLayout, row: Float64Array, out: NodeDisplacements): void {
  out.disp.fill(0)
  out.rot.fill(NaN)
  const axes = ['dx', 'dy', 'dz']
  const rotations = ['rx', 'ry', 'rz']
  for (let i = 0; i < index.nodeIds.length; i++) {
    const entry = layout.columns.disp.get(index.nodeIds[i])
    if (!entry) continue
    axes.forEach((axis, k) => {
      const c = entry.labels.indexOf(axis)
      if (c >= 0) out.disp[i * 3 + k] = row[entry.offset + c]
    })
    rotations.forEach((name, k) => {
      const c = entry.labels.indexOf(name)
      if (c >= 0) out.rot[i * 3 + k] = row[entry.offset + c]
    })
  }
}

/** Node positions with the displacement amplified by `scale`. */
export function displaceNodes(index: SceneIndex, nd: NodeDisplacements, scale: number, out: Float32Array): void {
  for (let k = 0; k < out.length; k++) out[k] = index.nodeCoords[k] + scale * nd.disp[k]
}

/**
 * Element segments (same layout as `fillSegmentPositions`) at the displaced shape, displacement amplified by
 * `scale`. Beam-columns with their end rotations recorded follow the Hermite cubic (small-displacement beam shape in
 * the member's local frame: bending in x–y from rz, and in 3D x–z from ry); every other span interpolates the end displacements linearly.
 */
export function fillDeformedSegments(index: SceneIndex, nd: NodeDisplacements, scale: number, out: Float32Array): void {
  const station = new Float32Array((index.segmentsPerSpan + 1) * 3)
  const c = index.nodeCoords
  const ndm3 = index.ndm === 3
  let o = 0
  index.elementNodes.forEach((rows, e) => {
    const f = index.elementFrames.subarray(e * 9, e * 9 + 9)
    const n = segmentsFor(index.elementKind[e])
    for (const span of index.elementSpans[e]) {
      const [a, b] = spanEnds(rows, span)
      const len = Math.hypot(c[b * 3] - c[a * 3], c[b * 3 + 1] - c[a * 3 + 1], c[b * 3 + 2] - c[a * 3 + 2])
      const rotOk = (i: number) => !Number.isNaN(nd.rot[i * 3 + 2]) && (!ndm3 || !Number.isNaN(nd.rot[i * 3 + 1]))
      const cubic = span === 0 && index.elementKind[e] === 'beam' && len > 1e-9 && rows.length === 2 && rotOk(a) && rotOk(b)
      const ends = cubic ? index.memberEnds.get(e) : undefined
      const u = (i: number) => [nd.disp[i * 3], nd.disp[i * 3 + 1], nd.disp[i * 3 + 2]]
      const rot = (i: number) => (ndm3 ? [nd.rot[i * 3], nd.rot[i * 3 + 1], nd.rot[i * 3 + 2]] : [0, 0, nd.rot[i * 3 + 2]])
      // The deformable part runs between any rigid offsets (its ends move with the arms, u + θ × d); the arms draw as the first and last segment.
      const [pa, pb] = flexibleEnds(c.subarray(a * 3, a * 3 + 3), c.subarray(b * 3, b * 3 + 3), ends)
      const arms = !!ends && [...ends.dI, ...ends.dJ].some((v) => v !== 0) && n >= 3
      const lenF = ends ? Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]) : len
      const da = ends ? armDisplacement(u(a), rot(a), ends.dI) : u(a), db = ends ? armDisplacement(u(b), rot(b), ends.dJ) : u(b)
      // End displacements and rotations in the member's local frame: u along it, v along local y, w along local z. Rotation about local z
      // bends the member in x–y; rotation about local y bends it in x–z with the opposite sign (dw/dx = -θy).
      const local = (v: number[], axis: number) => v[0] * f[axis * 3] + v[1] * f[axis * 3 + 1] + v[2] * f[axis * 3 + 2]
      const [ua, va, wa, ub, vb, wb] = [local(da, 0), local(da, 1), local(da, 2), local(db, 0), local(db, 1), local(db, 2)]
      let [tza, tzb] = cubic ? [local(rot(a), 2), local(rot(b), 2)] : [0, 0]
      let [tya, tyb] = cubic && ndm3 ? [local(rot(a), 1), local(rot(b), 1)] : [0, 0]
      // A released end turns freely of its node: its rotation is the one that leaves its moment zero (member load not included here).
      if (ends?.releaseZ) [tza, tzb] = releasedRotations(ends.releaseZ, lenF, ends.eiz, 0, va, tza, vb, tzb)
      if (ends?.releaseY) { const [sa, sb] = releasedRotations(ends.releaseY, lenF, ends.eiy, 0, wa, -tya, wb, -tyb); tya = -sa; tyb = -sb }
      for (let k = 0; k <= n; k++) {
        if (arms && (k === 0 || k === n)) {
          const r = k === 0 ? a : b
          for (let q = 0; q < 3; q++) station[k * 3 + q] = c[r * 3 + q] + scale * nd.disp[r * 3 + q]
          continue
        }
        const t = arms ? (k - 1) / (n - 2) : k / n
        let dx: number, dy: number, dz: number
        if (cubic) {
          const L = lenF, h1 = 1 - 3 * t * t + 2 * t ** 3, h2 = L * (t - 2 * t * t + t ** 3), h3 = 3 * t * t - 2 * t ** 3, h4 = L * (-t * t + t ** 3)
          const uu = ua + t * (ub - ua)
          const v = va * h1 + tza * h2 + vb * h3 + tzb * h4
          const w = wa * h1 - tya * h2 + wb * h3 - tyb * h4
          dx = uu * f[0] + v * f[3] + w * f[6]; dy = uu * f[1] + v * f[4] + w * f[7]; dz = uu * f[2] + v * f[5] + w * f[8]
        } else {
          dx = nd.disp[a * 3] + t * (nd.disp[b * 3] - nd.disp[a * 3]); dy = nd.disp[a * 3 + 1] + t * (nd.disp[b * 3 + 1] - nd.disp[a * 3 + 1]); dz = nd.disp[a * 3 + 2] + t * (nd.disp[b * 3 + 2] - nd.disp[a * 3 + 2])
        }
        const d = [dx, dy, dz]
        for (let q = 0; q < 3; q++) station[k * 3 + q] = pa[q] + t * (pb[q] - pa[q]) + scale * d[q]
      }
      for (let k = 0; k < n; k++) {
        for (let d = 0; d < 3; d++) {
          out[o + d] = station[k * 3 + d]
          out[o + 3 + d] = station[(k + 1) * 3 + d]
        }
        o += 6
      }
    }
  })
}

/**
 * Displacement text per recorded node, at the node's displayed position: one `name: value` line per
 * recorded component (e.g. `dx: 0.0123`), in recorded order, formatted by `fmt` (given the component name, to tell translations from rotations). Values are the true displacements, not scaled.
 */
export function nodeValueLabels(index: SceneIndex, layout: RunLayout, row: Float64Array, positions: Float32Array, fmt: (v: number, name: string) => string): NodeLabel[] {
  const labels: NodeLabel[] = []
  for (let i = 0; i < index.nodeIds.length; i++) {
    const entry = layout.columns.disp.get(index.nodeIds[i])
    if (!entry) continue
    const text = entry.labels.map((name, c) => `${name}: ${fmt(row[entry.offset + c], name)}`).join('\n')
    labels.push({ position: [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]], text })
  }
  return labels
}

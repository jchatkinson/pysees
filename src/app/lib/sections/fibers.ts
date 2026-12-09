import type { FiberSectionItem } from '@/app/types/model'

/** One fiber of a section: its position, area and uniaxial material. */
export interface SectionFiber { y: number; z: number; area: number; matTag: number }

const num = (v: unknown, fallback = 0) => { const n = Number(v); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : n }
const count = (v: unknown) => Math.max(1, Math.trunc(num(v, 1)))
const rad = (deg: number) => (deg * Math.PI) / 180

/** Area and centroid of a quadrilateral cell (shoelace), the way OpenSees' QuadCell places a patch fiber. */
function cell(pts: [number, number][], matTag: number): SectionFiber {
  let a2 = 0, cy = 0, cz = 0
  for (let i = 0; i < pts.length; i++) {
    const [y0, z0] = pts[i], [y1, z1] = pts[(i + 1) % pts.length]
    const c = y0 * z1 - y1 * z0
    a2 += c; cy += (y0 + y1) * c; cz += (z0 + z1) * c
  }
  if (a2 === 0) return { y: pts[0][0], z: pts[0][1], area: 0, matTag }
  return { y: cy / (3 * a2), z: cz / (3 * a2), area: Math.abs(a2) / 2, matTag }
}

/** A section's fibers, patches and layers as individual fibers, following OpenSees' discretisation (rect, quad and circ patches
 * cut into quadrilateral cells, each a fiber at its centroid; straight and circular layers of bars). Items it cannot read are listed
 * in `skipped`. */
export function sectionFibers(children: readonly FiberSectionItem[]): { fibers: SectionFiber[]; skipped: string[] } {
  const fibers: SectionFiber[] = []
  const skipped: string[] = []
  for (const child of children) {
    const a = child.args
    const matTag = num(a.matTag, NaN)
    if (child.kind === 'fiber') {
      fibers.push({ y: num(a.yloc), z: num(a.zloc), area: num(a.A), matTag })
    } else if (child.kind === 'patch' && (child.subType === 'rect' || child.subType === 'quad')) {
      const corners: [number, number][] = child.subType === 'rect'
        ? [[num(a.y1), num(a.z1)], [num(a.y2), num(a.z1)], [num(a.y2), num(a.z2)], [num(a.y1), num(a.z2)]]
        : [[num(a.yI), num(a.zI)], [num(a.yJ), num(a.zJ)], [num(a.yK), num(a.zK)], [num(a.yL), num(a.zL)]]
      // rect: numSubdivY along I→J (y), numSubdivZ along J→K (z); quad: numSubdivIJ, numSubdivJK.
      const n1 = count(child.subType === 'rect' ? a.numSubdivY : a.numSubdivIJ), n2 = count(child.subType === 'rect' ? a.numSubdivZ : a.numSubdivJK)
      const at = (s: number, t: number): [number, number] => {
        const w = [(1 - s) * (1 - t), s * (1 - t), s * t, (1 - s) * t]
        return [w.reduce((q, wi, k) => q + wi * corners[k][0], 0), w.reduce((q, wi, k) => q + wi * corners[k][1], 0)]
      }
      for (let j = 0; j < n2; j++) for (let i = 0; i < n1; i++) {
        const s0 = i / n1, s1 = (i + 1) / n1, t0 = j / n2, t1 = (j + 1) / n2
        fibers.push(cell([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)], matTag))
      }
    } else if (child.kind === 'patch' && child.subType === 'circ') {
      const yc = num(a.yCenter), zc = num(a.zCenter), r0 = num(a.intRad), r1 = num(a.extRad)
      const th0 = rad(num(a.startAng, 0)), th1 = rad(num(a.endAng, 360))
      const nc = count(a.numSubdivCirc), nr = count(a.numSubdivRad)
      const p = (r: number, th: number): [number, number] => [yc + r * Math.cos(th), zc + r * Math.sin(th)]
      for (let k = 0; k < nr; k++) for (let i = 0; i < nc; i++) {
        const ra = r0 + ((r1 - r0) * k) / nr, rb = r0 + ((r1 - r0) * (k + 1)) / nr
        const ta = th0 + ((th1 - th0) * i) / nc, tb = th0 + ((th1 - th0) * (i + 1)) / nc
        fibers.push(cell([p(ra, ta), p(rb, ta), p(rb, tb), p(ra, tb)], matTag))
      }
    } else if (child.kind === 'layer' && child.subType === 'straight') {
      const n = count(a.numFiber), area = num(a.areaFiber)
      const y0 = num(a.yStart), z0 = num(a.zStart), y1 = num(a.yEnd), z1 = num(a.zEnd)
      for (let i = 0; i < n; i++) {
        const f = n === 1 ? 0.5 : i / (n - 1)
        fibers.push({ y: y0 + (y1 - y0) * f, z: z0 + (z1 - z0) * f, area, matTag })
      }
    } else if (child.kind === 'layer' && child.subType === 'circ') {
      const n = count(a.numFiber), area = num(a.areaFiber), r = num(a.radius), yc = num(a.yCenter), zc = num(a.zCenter)
      const start = num(a.startAng, 0), end = num(a.endAng, 360 - 360 / n)
      // A full circle spaces n bars by 360/n (the last would sit on the first); an arc puts one at each end.
      const full = Math.abs(end - start - 360) < 1e-9
      const step = full ? 360 / n : n === 1 ? 0 : (end - start) / (n - 1)
      for (let i = 0; i < n; i++) {
        const th = rad(start + step * i)
        fibers.push({ y: yc + r * Math.cos(th), z: zc + r * Math.sin(th), area, matTag })
      }
    } else {
      skipped.push(`${child.kind} ${child.subType}`)
    }
  }
  return { fibers, skipped }
}

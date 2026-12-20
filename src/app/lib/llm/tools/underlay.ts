import { S, fail, levelIndex, point, POINT_SCHEMA, qty, r6 } from '../args'
import type { AnyTool, Args, Host, JsonSchema } from '../types'
import type { UnderlayEntity } from '@/app/types/underlays'
import type { ProjectState } from '@/app/lib/ops/types'
import { lengthSi } from '@/app/lib/units/units'
import { POINT_M, aligned, calibrated, parseDrawingScale, pdfToWorld, type P2 } from '@/app/lib/underlays/transform'

const PAGE_POINT: JsonSchema = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'A point on the page in PDF points [x, y] (1/72 in of paper, origin bottom left, y up), as page_text gives them' }

const deg = (r: number) => r6((r * 180) / Math.PI)

/** The underlay `id` of the project, or the only one when `id` is left out. */
function underlayOf(p: ProjectState, id: unknown): UnderlayEntity {
  const us = p.layout.underlays
  if (id === undefined) return us.length === 1 ? us[0] : fail(us.length ? `Give id: there are ${us.length} underlays (${us.map((u) => `${u.id} ${u.name}`).join(', ')}).` : 'No underlays: add one first.')
  return us.find((u) => u.id === Number(id) || u.name === id) ?? fail(`No underlay ${JSON.stringify(id)}; underlays: ${us.map((u) => `${u.id} ${u.name}`).join(', ') || 'none'}.`)
}

/** World units per PDF point from "1:100", '1/8" = 1\'-0"', or a number (world units per point). */
function scaleOf(p: ProjectState, v: unknown): number {
  if (typeof v === 'number') return v > 0 ? v : fail('scale must be positive.')
  const ratio = parseDrawingScale(String(v)) ?? fail(`scale: "${v}" is not a drawing scale such as "1:100" or '1/8" = 1'-0"'.`)
  const unit = p.model.config?.units?.length ?? fail('A unitless model takes scale as a number: model length units per PDF point.')
  return (ratio * POINT_M) / lengthSi(unit)
}

/** The placement as an agent reads it: the printed scale, the world rectangle it covers and the corners. */
function describe(p: ProjectState, u: UnderlayEntity) {
  const unit = p.model.config?.units?.length, [x0, y0, x1, y1] = u.crop ?? [0, 0, u.pageSize[0], u.pageSize[1]]
  const corners = ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).map((c) => pdfToWorld(u, c).map(r6))
  const level = u.level === null ? 'base' : p.layout.levels.find((l) => l.id === u.level)?.label ?? u.level
  return {
    id: u.id, name: u.name, file: u.fileName, page: u.page, pageSize: u.pageSize.map(r6), level,
    origin: u.origin.map(r6), rotationDeg: deg(u.rotation), scale: r6(u.scale), ...(unit ? { drawingScale: `1:${r6((u.scale * lengthSi(unit)) / POINT_M)}` } : {}),
    covers: { corners, ...(u.crop ? { crop: u.crop.map(r6) } : {}) }, opacity: u.opacity, knockout: u.knockout, visible: u.visible,
  }
}

const pdfHost = (h: Host) => h.pdf ?? fail('PDF underlays need the Studio tab (this host has no browser PDF store).')

export const UNDERLAY_TOOLS: AnyTool[] = [
  {
    name: 'underlay',
    description: 'PDF drawings under a level\'s plan, to trace over (layout, like grids: not in the model or its undo; the PDF stays in the user\'s browser). '
      + 'Actions: list; add (file: a PDF path on the user\'s computer, page, level, scale "1:100" or \'1/8" = 1\\\'-0"\', origin); page_text (the page\'s words with their page points and where they land in the model now, filter by text: find grid bubbles, dimensions, title-block scale; each item\'s center is the middle of its text, which for a bubble label is on its grid line); '
      + 'place (set scale, origin, rotationDeg; or align: one or two { page: [x, y], to: point } pairs, a point being [x, y] or { grid: ["A", "1"] }: one pair moves the sheet, two also rotate and, unless keepScale, rescale; or calibrate: { from: page point, to: page point, distance } rescales about from); '
      + 'update (name, level, page, opacity 0–1, knockout, visible, crop [x0, y0, x1, y1] in page points, or null for the whole page); remove. '
      + 'To line a drawing up with the model: page_text for two grid bubbles far apart (or their intersections), then place with align to the matching grid intersections; check with screenshot view plan.',
    input: S.obj({
      action: S.str(undefined, ['list', 'add', 'page_text', 'place', 'update', 'remove']),
      id: S.any('Underlay id or name (optional when there is only one)'),
      file: S.str('add: path of the PDF on the user\'s computer'),
      page: S.int('add/update: 1-based page'),
      level: S.any('add/update: level label or index (the base when omitted)'),
      name: S.str(), scale: S.any('Drawing scale "1:100" or \'1/4" = 1\\\'-0"\', or a number: model length units per PDF point'),
      origin: POINT_SCHEMA, rotationDeg: S.num('Counter-clockwise, degrees'),
      align: S.arr(S.obj({ page: PAGE_POINT, to: POINT_SCHEMA }, ['page', 'to']), 'place: one or two page → model point pairs'),
      keepScale: S.bool('place with two align pairs: rotate only, keep the scale'),
      calibrate: S.obj({ from: PAGE_POINT, to: PAGE_POINT, distance: S.qty('Their real distance apart') }, ['from', 'to', 'distance']),
      text: S.str('page_text: only items containing this (case ignored); a regex when it starts and ends with /'),
      opacity: S.num(), knockout: S.bool(), visible: S.bool(),
      crop: { anyOf: [{ type: 'array', items: { type: 'number' }, minItems: 4, maxItems: 4 }, { type: 'null' }], description: 'update: [x0, y0, x1, y1] in page points, or null' },
      data: S.str('Filled in by the MCP server from file (base64)'), fileName: S.str('Filled in by the MCP server'),
    }, ['action']),
    run: async (a: Args, h) => {
      const p = h.project()
      if (!p.model.config) fail('No model yet: new_model first.')
      const levelOf = (v: unknown) => (v === undefined ? null : p.layout.levels[levelIndex(p.layout.levels, v, true)]?.id ?? null)
      switch (a.action) {
        case 'list': return { data: { underlays: p.layout.underlays.map((u) => describe(p, u)) } }
        case 'add': {
          if (typeof a.data !== 'string') fail(a.file ? 'The file was not read: this MCP server does not read underlay files (update pysees-mcp).' : 'Give file: the PDF\'s path.')
          const bin = atob(a.data), bytes = new Uint8Array(bin.length)
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
          const name = String(a.fileName ?? 'drawing.pdf')
          const stored = await pdfHost(h).store(bytes.buffer, name).catch((e: unknown) => fail(`Could not read ${name} as a PDF: ${e instanceof Error ? e.message : e}`))
          const page = a.page ?? 1
          if (page < 1 || page > stored.pages.length) fail(`${name} has ${stored.pages.length} page(s).`)
          const o = a.origin === undefined ? [0, 0] : point(p, a.origin, 'origin')
          const entity: Omit<UnderlayEntity, 'id'> = {
            name: a.name ?? `${name.replace(/\.pdf$/i, '')}${stored.pages.length > 1 ? ` p${page}` : ''}`, file: stored.hash, fileName: name, page, pageSize: stored.pages[page - 1],
            level: levelOf(a.level), origin: [o[0], o[1]], scale: a.scale === undefined ? scaleOf(p, p.model.config?.units ? '1:100' : 1) : scaleOf(p, a.scale),
            rotation: ((a.rotationDeg ?? 0) * Math.PI) / 180, opacity: 0.6, knockout: true, visible: true,
          }
          const r = h.op('underlay.add', { entity })
          const id = r.output ?? fail('Could not add the underlay.')
          return { data: { ...describe(h.project(), underlayOf(h.project(), id)), pages: stored.pages.length, ...(a.scale === undefined ? { note: 'No scale given: placed at 1:100. Use place to set it.' } : {}) } }
        }
        case 'page_text': {
          const u = underlayOf(p, a.id), got = await pdfHost(h).text(u.file, u.page)
          const items = got?.items ?? fail(`The PDF of underlay ${u.id} is not in this browser (relink it in Model › Underlays).`)
          const f = typeof a.text === 'string' && a.text ? (/^\/.+\/$/.test(a.text) ? new RegExp(a.text.slice(1, -1), 'i') : null) : null
          const hits = items.filter((t) => !a.text || (f ? f.test(t.str) : t.str.toLowerCase().includes(String(a.text).toLowerCase())))
          const out = hits.slice(0, 300).map((t) => {
            const c: P2 | null = t.cx !== undefined && t.cy !== undefined ? [t.cx, t.cy] : null
            return { text: t.str, page: [r6(t.x), r6(t.y)], ...(c ? { center: c.map(r6) } : {}), height: r6(t.h), ...(t.w !== undefined ? { width: r6(t.w) } : {}), model: pdfToWorld(u, c ?? [t.x, t.y]).map(r6) }
          })
          return { data: { underlay: u.id, pageSize: u.pageSize.map(r6), items: out, ...(hits.length > out.length ? { more: hits.length - out.length } : {}), ...(items.length ? {} : { note: 'The page has no text layer (a scan): align by points you read from a screenshot instead.' }), positions: 'page = the start of each text run (baseline, left) and center = its middle (half its width along, about half a capital\'s height up: where a grid bubble\'s line passes through its label), in PDF points; model = where the center lies under the current placement.' } }
        }
        case 'place': {
          const u = underlayOf(p, a.id)
          let pl: Pick<UnderlayEntity, 'origin' | 'scale' | 'rotation'> = { origin: u.origin, scale: u.scale, rotation: u.rotation }
          if (a.scale !== undefined) { const c: P2 = [u.pageSize[0] / 2, u.pageSize[1] / 2], w = pdfToWorld(pl, c); pl = { ...pl, scale: scaleOf(p, a.scale) }; pl = aligned(pl, pdfToWorld(pl, c), w)! } // about the page's centre
          if (a.rotationDeg !== undefined) { const c: P2 = [u.pageSize[0] / 2, u.pageSize[1] / 2], w = pdfToWorld(pl, c); pl = { ...pl, rotation: (a.rotationDeg * Math.PI) / 180 }; pl = aligned(pl, pdfToWorld(pl, c), w)! }
          if (a.origin !== undefined) { const o = point(p, a.origin, 'origin'); pl = { ...pl, origin: [o[0], o[1]] } }
          if (a.calibrate) {
            const c = a.calibrate as { from: P2; to: P2; distance: unknown }
            pl = calibrated(pl, pdfToWorld(pl, c.from), pdfToWorld(pl, c.to), qty(p.model, c.distance, 'length', 'calibrate.distance')) ?? fail('calibrate: from and to coincide, or distance is not positive.')
          }
          if (a.align) {
            const pairs = (a.align as { page: P2; to: unknown }[]).map((x, i) => ({ s: pdfToWorld(pl, x.page), w: point(p, x.to, `align[${i}].to`) }))
            if (!pairs.length || pairs.length > 2) fail('align: give one or two pairs.')
            const [s1, s2] = pairs
            pl = aligned(pl, s1.s, [s1.w[0], s1.w[1]], s2?.s, s2 ? [s2.w[0], s2.w[1]] : undefined, !!a.keepScale) ?? fail('align: the two page points (or the two targets) coincide.')
          }
          const r = h.op('underlay.update', { id: u.id, patch: pl })
          if (r.diagnostics?.some((d) => d.severity === 'error')) fail(r.diagnostics.map((d) => d.message).join(' '))
          const now = underlayOf(h.project(), u.id)
          const check = (a.align as { page: P2; to: unknown }[] | undefined)?.map((x) => ({ page: x.page, lands: pdfToWorld(now, x.page).map(r6) }))
          return { data: { ...describe(h.project(), now), ...(check ? { alignCheck: check } : {}) } }
        }
        case 'update': {
          const u = underlayOf(p, a.id), patch: Partial<Omit<UnderlayEntity, 'id'>> = {}
          if (a.name !== undefined) patch.name = a.name
          if (a.level !== undefined) patch.level = levelOf(a.level)
          if (a.opacity !== undefined) patch.opacity = Math.max(0, Math.min(1, a.opacity))
          if (a.knockout !== undefined) patch.knockout = a.knockout
          if (a.visible !== undefined) patch.visible = a.visible
          if (a.crop !== undefined) {
            if (a.crop === null) patch.crop = undefined
            else { const [x0, y0, x1, y1] = a.crop as number[]; if (!(x1 > x0 && y1 > y0)) fail('crop: [x0, y0, x1, y1] with x1 > x0 and y1 > y0.'); patch.crop = [x0, y0, x1, y1] }
          }
          if (a.page !== undefined && a.page !== u.page) {
            const got = await pdfHost(h).text(u.file, a.page) ?? fail(`Page ${a.page} is not in the PDF (or the PDF is not in this browser).`)
            patch.page = a.page; patch.pageSize = got.size; patch.crop = undefined
          }
          if (!Object.keys(patch).length) fail('Nothing to update.')
          const r = h.op('underlay.update', { id: u.id, patch })
          if (r.diagnostics?.some((d) => d.severity === 'error')) fail(r.diagnostics.map((d) => d.message).join(' '))
          return { data: describe(h.project(), underlayOf(h.project(), u.id)) }
        }
        case 'remove': { const u = underlayOf(p, a.id); h.op('underlay.remove', { id: u.id }); return { data: { removed: u.id } } }
      }
      return fail(`Unknown action ${a.action}.`)
    },
  },
]

import { describe, expect, it } from 'vitest'
import { towerSize, towerTemplate, TOWER_DEFAULTS, type TowerParams } from '@/app/lib/templates'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { runCarapace } from '@/app/lib/commands/carapaceRunner'

describe('tower template', () => {
  it.each([TOWER_DEFAULTS, { ...TOWER_DEFAULTS, core: false }, { ...TOWER_DEFAULTS, stories: 2, baysX: 3, baysY: 1, mesh: 3 }])('reports its own size (%o)', (p) => {
    const t = towerTemplate(p), m = modelFromWrites(t.ndm, t.ndf, t.writes)
    const size = towerSize(p)
    expect([m.nodes.size, m.elements.size]).toEqual([size.nodes, size.elements])
    expect(size.dofs).toBe(6 * (m.nodes.size - m.fixes.size))
    expect(t.levels).toHaveLength(p.stories + 1)
  })

  it('builds a core of two C walls with coupling beams that every node belongs to, and solves', () => {
    const p: TowerParams = { stories: 2, storyH: 3.5, baysX: 3, bayX: 8, baysY: 2, bayY: 8, mesh: 4, core: true }
    const t = towerTemplate(p), m = modelFromWrites(t.ndm, t.ndf, t.writes)
    const walls = [...m.elements.values()].filter((e) => e.eleType === 'ShellMITC4' && e.args.secTag === 2)
    // Each C: 2 flanges of 3 cells and a web of 4, two rows per storey.
    expect(walls).toHaveLength(2 * (3 + 4 + 3) * 2 * p.stories)
    const coupling = [...m.elements.values()].filter((e) => e.eleType === 'ElasticBeamColumn' && e.args.A === 0.32)
    expect(coupling).toHaveLength(2 * 2 * p.stories)
    const used = new Set([...m.elements.values()].flatMap((e) => e.nodes))
    expect([...m.nodes.keys()].filter((id) => !used.has(id))).toEqual([])
    // No column stands in the core box (x 4..20, y 4..12, around the plan centre).
    const inBox = (id: number) => { const [x, y] = m.nodes.get(id)!.coords; return x >= 4 && x <= 20 && y >= 4 && y <= 12 }
    expect([...m.elements.values()].filter((e) => e.args.A === 0.36 && e.nodes.every(inBox))).toEqual([])
    const run = runCarapace(m, { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 })
    expect(run.error).toBeNull()
  })

  it('leaves the core out when the plan has no room around it', () => {
    const t = towerTemplate({ stories: 1, storyH: 3, baysX: 2, bayX: 6, baysY: 1, bayY: 6, mesh: 2, core: true })
    expect(t.writes.some((w) => w.kind === 'section' && w.entity.id === 2)).toBe(false)
  })
})

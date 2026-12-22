import { describe, expect, it } from 'vitest'
import { withSharedShapes } from '@/app/lib/modal'

describe('withSharedShapes', () => {
  it('fills in the shapes a stage shares with the stage that solved them, without copying', () => {
    const mode = (frequency: number, shape: number[]) => ({ frequency, shape, participation: [1], massRatio: [0.5] })
    const stage = (stageIndex: number, modes: ReturnType<typeof mode>[], shapesFrom?: number) => ({ stageIndex, stageId: `s${stageIndex}`, ndf: 3, totalMass: [1], modes, ...(shapesFrom === undefined ? {} : { shapesFrom }) })
    const solved = stage(1, [mode(2, [1, 0, 0]), mode(5, [0, 1, 0])])
    const out = withSharedShapes([solved, stage(3, [mode(2, []), mode(5, [])], 1)])
    expect(out[0]).toBe(solved)
    expect(out[1].modes.map((m) => m.shape)).toEqual([[1, 0, 0], [0, 1, 0]])
    expect(out[1].modes[1].shape).toBe(solved.modes[1].shape)
  })
})

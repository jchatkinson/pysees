import { describe, expect, it } from 'vitest'
import { ALL_FIXTURES, plateFixture, towerFixture } from '@/app/lib/commands/testkit'
import { studBuildingTemplate } from '@/app/lib/studBuildingTemplate'
import { modelFromWrites } from '@/app/lib/commands/testkit'
import { CASES } from '@/app/lib/verification/cases'
import { compileInputV1 } from './compileInputV1'
import { resultsSize } from './resultsSize'
import { stagePlan } from './runProgress'

const wood = () => { const t = studBuildingTemplate(); return { name: 'stud building', model: modelFromWrites(3, 6, t.writes), history: { commands: t.analysisCommands, cursor: t.analysisCommands.length - 1 } } }

describe('results size without compiling', () => {
  it('counts the stages and values the compiler lays out, for every fixture and verification case', () => {
    const models = [...ALL_FIXTURES(), plateFixture(), towerFixture(), wood(), ...CASES.map((c) => ({ name: c.id, ...c.build() }))]
    let compared = 0
    for (const { name, model, history } of models) {
      const c = compileInputV1(model, history)
      if (!c.input) continue
      compared++
      expect({ name, ...resultsSize(model, history) }).toEqual({ name, plan: stagePlan(c.input), width: c.rowLayout.width })
    }
    expect(compared).toBeGreaterThan(CASES.length)
  })

  it('has no stages when every analysis is disabled', () => {
    const { model, history } = towerFixture()
    expect(resultsSize(model, { ...history, commands: history.commands.map((c) => ({ ...c, disabled: true })) })).toEqual({ plan: [], width: 0 })
  })
})

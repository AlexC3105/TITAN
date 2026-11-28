import { create } from 'zustand'
import { runScenario, validateAssumptions, type ScenarioAssumption, type ScenarioResult } from '@shared/intelligence/scenario.ts'
import type { EvaluationInput } from '@shared/intelligence/types.ts'

// What if scenarios. Deliberately separate from the feed store and never
// persisted: running a scenario reads a copy of the current input and stores
// only its own result. Clearing it leaves no trace.

interface ScenarioState {
  assumptions: ScenarioAssumption[]
  result: ScenarioResult | null
  errors: string[]
  add: (a: ScenarioAssumption) => void
  remove: (index: number) => void
  run: (input: EvaluationInput) => void
  reset: () => void
}

export const useScenarioStore = create<ScenarioState>()((set, get) => ({
  assumptions: [],
  result: null,
  errors: [],
  add: (a) => set({ assumptions: [...get().assumptions, a], result: null, errors: [] }),
  remove: (index) => set({ assumptions: get().assumptions.filter((_, i) => i !== index), result: null, errors: [] }),
  run: (input) => {
    const v = validateAssumptions(get().assumptions, input.region)
    if (!v.ok) return set({ errors: v.errors, result: null })
    set({ result: runScenario(input, v.assumptions), errors: [] })
  },
  reset: () => set({ assumptions: [], result: null, errors: [] }),
}))

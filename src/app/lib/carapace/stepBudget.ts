// Steps per `advance()` call adapt so one call takes about TARGET_CALL_MS: long enough that the per-call overhead (outcome
// conversion, a macrotask yield) is noise, short enough that progress and a cancel are seen within a few hundred ms. A step can
// cost microseconds (a small elastic model) or seconds (a large nonlinear one), so no fixed budget suits both.
const TARGET_CALL_MS = 250
const MAX_STEP_BUDGET = 4096

/** The next call's step budget from the last call's: scaled toward TARGET_CALL_MS at the measured time per step, growing at most
 * 4x per call (one cheap step says little about the next), never below 1. A call that took no step (a modal or reset stage, or
 * the end of a stage) keeps the budget. */
export function nextStepBudget(budget: number, stepsTaken: number, ms: number): number {
  if (stepsTaken === 0) return budget
  const want = ms > 0 ? TARGET_CALL_MS * stepsTaken / ms : budget * 4
  return Math.max(1, Math.min(MAX_STEP_BUDGET, budget * 4, Math.floor(want)))
}

// SPDX-License-Identifier: MPL-2.0
import { checkPlan, type Baseline, type ChangePlan } from '@eft/core'
import type { CaptureRequest } from './baseline.js'
import type { ChangePlanner } from './change-planner.js'

/**
 * A presented plan is only a claim. The project is read again, and the plan returned is the one
 * derived here. An edited, foreign or outdated plan does not match and is refused.
 */
export async function rederivePlan(
  planner: ChangePlanner,
  presented: ChangePlan,
  request: CaptureRequest
): Promise<ChangePlan> {
  return (await rederive(planner, presented, request)).plan
}

/** The same, with what was observed while deriving it: the state before anything is changed. */
export async function rederive(
  planner: ChangePlanner,
  presented: ChangePlan,
  request: CaptureRequest
): Promise<{ baseline: Baseline; plan: ChangePlan }> {
  await checkPlan(presented)
  const derived = await planner.plan(request)
  if (derived.plan.semanticId !== presented.semanticId) throw Error('stale-or-altered-plan')
  return derived
}

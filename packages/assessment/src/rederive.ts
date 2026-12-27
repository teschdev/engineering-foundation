// SPDX-License-Identifier: MPL-2.0
import { checkPlan, type ChangePlan } from '@eft/core'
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
  await checkPlan(presented)
  const { plan } = await planner.plan(request)
  if (plan.semanticId !== presented.semanticId) throw Error('stale-or-altered-plan')
  return plan
}

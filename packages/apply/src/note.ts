// SPDX-License-Identifier: MPL-2.0
import type { Baseline, ChangePlan } from '@eft/core'

export interface Target {
  readonly operationId: string
  readonly capabilityId: string
  readonly scope: ChangePlan['content']['intents'][number]['target']['scope']
}
/** What an attempt keeps to be verified later. */
export interface Note {
  readonly baseline: Baseline
  readonly targets: readonly Target[]
}

export function noteOf(baseline: Baseline, plan: ChangePlan, applied: readonly { id: string }[]): string {
  const ids = new Set(applied.map((o) => o.id))
  const targets = plan.content.intents.flatMap(({ operationId, target }) =>
    operationId !== null && ids.has(operationId)
      ? [{ operationId, capabilityId: target.capabilityId, scope: target.scope }]
      : []
  )
  return JSON.stringify({ baseline, targets } satisfies Note)
}

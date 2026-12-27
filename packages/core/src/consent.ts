// SPDX-License-Identifier: MPL-2.0
import { checkPlan, type ChangePlan, type PlannedOperation } from './change-plan.js'

/** Proof that a person chose these operations of this plan. It only means something to its desk. */
export interface Consent {
  readonly planDigest: string
  readonly operationIds: readonly string[]
}
export interface ConsentDesk {
  /** The selection is taken as given: nothing is added to it and nothing is dropped from it. */
  grant(plan: ChangePlan, operationIds: readonly string[]): Promise<Consent>
  /** Spends the consent, whether or not the attempt goes on to succeed. */
  redeem(consent: Consent, plan: ChangePlan): readonly PlannedOperation[]
}

/**
 * One desk is one session. Consent lives in memory only, so it cannot be saved, copied,
 * edited or replayed by another run.
 */
export function createConsentDesk(): ConsentDesk {
  const granted = new WeakMap<Consent, readonly PlannedOperation[]>()
  return {
    async grant(plan, operationIds): Promise<Consent> {
      // Copied first: the caller may keep changing its own objects while they are checked.
      const copy = structuredClone(plan)
      const chosen = [...operationIds]
      await checkPlan(copy)
      const wanted = new Set(chosen)
      const operations = copy.content.operations.filter((operation) => wanted.has(operation.id))
      if (!chosen.length || wanted.size !== chosen.length || operations.length !== chosen.length)
        throw Error('invalid-selection')
      if (!operations.every((operation) => operation.requires.every((needed) => wanted.has(needed))))
        throw Error('missing-prerequisite')
      const consent: Consent = Object.freeze({
        planDigest: copy.digest,
        operationIds: Object.freeze(operations.map((operation) => operation.id))
      })
      granted.set(consent, operations)
      return consent
    },
    redeem(consent, plan): readonly PlannedOperation[] {
      const operations = granted.get(consent)
      if (!operations) throw Error('consent-unknown-or-spent')
      granted.delete(consent)
      if (plan.digest !== consent.planDigest) throw Error('consent-for-another-plan')
      return structuredClone(operations)
    }
  }
}

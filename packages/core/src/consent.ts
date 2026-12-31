// SPDX-License-Identifier: MPL-2.0
import { checkPlan, type ChangePlan, type PlannedOperation } from './change-plan.js'

/** Proof that a person chose these operations of this plan. It only means something to its desk. */
export interface Consent {
  /** The semantic identity of the plan: the same content derived again is the same plan. */
  readonly planId: string
  readonly operationIds: readonly string[]
}
export interface ConsentDesk {
  /** The selection is taken as given: nothing is added to it and nothing is dropped from it. */
  grant(plan: ChangePlan, operationIds: readonly string[]): Promise<Consent>
  /** Spends the consent, whether or not the attempt goes on to succeed. The plan is one derived here. */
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
        planId: copy.semanticId,
        operationIds: Object.freeze(operations.map((operation) => operation.id))
      })
      granted.set(consent, operations)
      return consent
    },
    redeem(consent, plan): readonly PlannedOperation[] {
      const operations = granted.get(consent)
      if (!operations) throw Error('consent-unknown-or-spent')
      granted.delete(consent)
      if (plan.semanticId !== consent.planId) throw Error('consent-for-another-plan')
      return structuredClone(operations)
    }
  }
}

/** Putting one file back is a change of its own, with its own consent. */
export interface Restoration {
  readonly attempt: string
  readonly operationId: string
  /**
   * What the person was told when asked. The first three write the original back, or remove a
   * file EFT created, and `created` removes one; the others only settle the record.
   */
  readonly found:
    | 'applied'
    | 'partial'
    | 'missing'
    | 'created'
    | 'installed'
    | 'original'
    | 'altered'
    | 'untouched'
}
export interface RestoreDesk {
  grant(restoration: Restoration): Restoration
  /** Spends the consent and returns what it was given for. */
  redeem(consent: Restoration): Restoration
}
export function createRestoreDesk(): RestoreDesk {
  const granted = new WeakSet<Restoration>()
  return {
    grant({ attempt, operationId, found }): Restoration {
      const consent: Restoration = Object.freeze({ attempt, operationId, found })
      granted.add(consent)
      return consent
    },
    redeem(consent): Restoration {
      if (!granted.delete(consent)) throw Error('consent-unknown-or-spent')
      return consent
    }
  }
}

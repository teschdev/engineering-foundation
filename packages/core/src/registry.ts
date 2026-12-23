// SPDX-License-Identifier: MPL-2.0
import type {
  CapabilityDefinition,
  CapabilityId,
  CapabilityImplementation,
  ImplementationId
} from '@eft/contracts'
import type { AssessmentEngine, AssessmentValidators } from './operations.js'

export function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

// Guard failures are operational faults. Do not expose exception text or accept truthy non-booleans.
function required<T>(guard: (value: unknown) => value is T): (value: unknown) => value is T {
  if (typeof guard !== 'function') throw new Error('missing-validator')
  return (value: unknown): value is T => {
    let verdict: unknown
    try {
      verdict = guard(value)
    } catch {
      throw new Error('validator-failure')
    }
    if (typeof verdict !== 'boolean') throw new Error('validator-failure')
    return verdict
  }
}

export function validators(input: AssessmentValidators): AssessmentValidators {
  if (!input) throw new Error('missing-validator')
  return {
    isDefinition: required(input.isDefinition),
    isCapabilityId: required(input.isCapabilityId),
    isImplementationId: required(input.isImplementationId),
    isContext: required(input.isContext),
    isApplicabilityResult: required(input.isApplicabilityResult),
    isResult: required(input.isResult),
    isFinding: required(input.isFinding)
  }
}

export function register(
  definitions: readonly CapabilityDefinition[],
  implementations: readonly CapabilityImplementation[],
  validate: AssessmentValidators
): Omit<AssessmentEngine, 'run'> {
  const capabilities = new Map<CapabilityId, CapabilityDefinition>()
  const entries = new Map<ImplementationId, CapabilityImplementation>()
  for (const item of definitions) {
    const copy = { ...item }
    if (!validate.isDefinition(copy)) throw new Error('invalid-definition')
    if (capabilities.has(copy.id)) throw new Error('duplicate-capability')
    capabilities.set(copy.id, Object.freeze(copy))
  }
  for (const item of implementations) {
    if (!item) throw new Error('invalid-implementation')
    const { id, capabilityId, supports, applicability, assess } = item
    if (
      !validate.isImplementationId(id) ||
      !validate.isCapabilityId(capabilityId) ||
      typeof supports !== 'function' ||
      typeof applicability !== 'function' ||
      typeof assess !== 'function'
    )
      throw new Error('invalid-implementation')
    if (!capabilities.has(capabilityId)) throw new Error('orphan-implementation')
    if (entries.has(id)) throw new Error('duplicate-implementation')
    entries.set(
      id,
      Object.freeze({
        id,
        capabilityId,
        supports: supports.bind(item),
        applicability: applicability.bind(item),
        assess: assess.bind(item)
      })
    )
  }
  return {
    definitions: Object.freeze([...capabilities.values()].sort(byId)),
    implementations: Object.freeze([...entries.values()].sort(byId)),
    definition: (id): CapabilityDefinition | undefined => capabilities.get(id),
    implementation: (id): CapabilityImplementation | undefined => entries.get(id)
  }
}

// SPDX-License-Identifier: MPL-2.0
import type { AssessmentContext, CapabilityId, CapabilityImplementation } from '@eft/contracts'
import type {
  AssessmentValidators,
  Candidate,
  CapabilityResolution,
  DiagnosticCode,
  EngineDiagnostic,
  ImplementationSelection
} from './operations.js'
import { plainData, snapshot } from './request.js'

function inspect(
  item: CapabilityImplementation,
  context: AssessmentContext,
  v: AssessmentValidators,
  diagnostics: EngineDiagnostic[]
): Candidate {
  const implementationId = item.id
  function problem(code: DiagnosticCode, compatibility: Candidate['compatibility']): Candidate {
    diagnostics.push({
      phase: 'resolution',
      implementationId,
      scope: context.scope,
      capabilityId: item.capabilityId,
      code
    })
    return { implementationId, compatibility }
  }
  let compatibility: unknown
  try {
    compatibility = item.supports(context)
  } catch {
    return problem('compatibility-error', 'error')
  }
  if (compatibility === false) return { implementationId, compatibility }
  if (compatibility === 'unknown') return problem('compatibility-unknown', 'unknown')
  if (compatibility !== true) return problem('invalid-compatibility', 'error')
  let response: unknown
  try {
    response = item.applicability(context)
  } catch {
    return problem('applicability-error', true)
  }
  if (!plainData(response) || !v.isApplicabilityResult(response))
    return problem('invalid-applicability', true)
  if (response.applicability === 'unknown') problem('applicability-unknown', true)
  return { implementationId, compatibility, applicability: snapshot(response) }
}

export function resolve(
  context: AssessmentContext,
  capabilityId: CapabilityId,
  known: boolean,
  available: readonly CapabilityImplementation[],
  selections: readonly ImplementationSelection[],
  v: AssessmentValidators,
  diagnostics: EngineDiagnostic[]
): CapabilityResolution {
  const target = { scope: context.scope, capabilityId }
  const candidates: Candidate[] = []
  function skip(reason: DiagnosticCode): CapabilityResolution {
    diagnostics.push({ ...target, phase: 'resolution', code: reason })
    return { ...target, candidates, selected: [], reason }
  }
  if (!known) return skip('unknown-capability')
  const selection = selections[0]
  let items = available
  if (selection) {
    const ids = selection.implementationIds
    if (
      selections.length !== 1 ||
      !Array.isArray(ids) ||
      !ids.length ||
      !ids.every((id) => v.isImplementationId(id)) ||
      new Set(ids).size !== ids.length
    )
      return skip('invalid-selection')
    items = available.filter((item) => ids.includes(item.id))
    if (items.length !== ids.length) return skip('invalid-selection')
  }
  if (!items.length) return skip('no-implementation')
  const start = diagnostics.length
  for (const item of items) candidates.push(inspect(item, context, v, diagnostics))
  const eligible = candidates.filter((c) => c.applicability?.applicability === 'applicable')
  if (selection && eligible.length !== items.length) return skip('invalid-selection')
  const problem = diagnostics[start]
  if (problem) return { ...target, candidates, selected: [], reason: problem.code }
  if (!eligible.length)
    return skip(candidates.some((c) => c.applicability) ? 'not-applicable' : 'unsupported-context')
  if (!selection && eligible.length > 1) return skip('ambiguous-implementation')
  return { ...target, candidates, selected: eligible.map((c) => c.implementationId) }
}

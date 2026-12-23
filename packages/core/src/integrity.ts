// SPDX-License-Identifier: MPL-2.0
import type { Assessment, CapabilityExecutionResult, Evidence, EvidenceId, Finding } from '@eft/contracts'
import type { AssessmentValidators, DiagnosticCode, Execution, EngineDiagnostic } from './operations.js'
import { scopeKey, snapshot, plainData } from './request.js'
import { byId } from './registry.js'

export function decode(raw: unknown, v: AssessmentValidators): CapabilityExecutionResult | undefined {
  if (!plainData(raw) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return
  if ('result' in raw || 'findings' in raw) {
    if (
      Object.keys(raw).length !== 2 ||
      !Object.hasOwn(raw, 'result') ||
      !Object.hasOwn(raw, 'findings') ||
      !('result' in raw) ||
      !('findings' in raw) ||
      !v.isResult(raw.result) ||
      !Array.isArray(raw.findings)
    )
      return
    const findings: Finding[] = []
    for (const item of raw.findings) {
      if (!v.isFinding(item)) return
      findings.push(item)
    }
    return { result: raw.result, findings }
  }
  if (v.isResult(raw)) return { result: raw, findings: [] }
}

export function inconsistency(entry: Execution): DiagnosticCode | undefined {
  const {
    result: { assessment: a, evidence },
    findings,
    capabilityId,
    implementationId,
    scope
  } = entry
  if (
    a.implementationId !== implementationId ||
    a.applicability !== 'applicable' ||
    a.status === 'not-assessed' ||
    [a, ...evidence, ...findings].some(
      (x) => x.capabilityId !== capabilityId || scopeKey(x.scope) !== scopeKey(scope)
    )
  )
    return 'inconsistent-result'
  const index = new Map(evidence.map((e) => [e.id, e]))
  if (index.size !== evidence.length) return 'duplicate-evidence'
  if (new Set(findings.map((f) => f.id)).size !== findings.length) return 'duplicate-finding'
  for (const item of [a, ...findings]) {
    if (item.evidenceIds.some((id) => !index.has(id))) return 'orphan-reference'
    if (new Set(item.evidenceIds).size !== item.evidenceIds.length) return 'inconsistent-result'
  }
  if ((a.policyCompliance === 'compliant' || a.policyCompliance === 'noncompliant') && !a.policy)
    return 'unsupported-compliance'
  if (a.assurance === 'verified' || a.assurance === 'enforced') {
    const supporting = evidence.filter((e) => a.evidenceIds.includes(e.id))
    const insufficient = ['human-confirmation', 'ai-analysis', 'configuration', 'ci-configuration', 'file']
    if (!supporting.some((e) => !insufficient.includes(e.type))) return 'unsupported-assurance'
    // A passing run alone says nothing about mandatory blocking.
    if (
      a.assurance === 'enforced' &&
      !supporting.some((e) => e.type === 'external-state' || e.type === 'static-analysis')
    )
      return 'unsupported-assurance'
  }
}

export function ordered(entry: Execution): Execution {
  const { assessment, evidence } = entry.result
  function references(ids: readonly EvidenceId[]): EvidenceId[] {
    return [...ids].sort()
  }
  return snapshot({
    ...entry,
    result: {
      assessment: { ...assessment, evidenceIds: references(assessment.evidenceIds) },
      evidence: [...evidence].sort(byId)
    },
    findings: [...entry.findings].sort(byId).map((f) => ({ ...f, evidenceIds: references(f.evidenceIds) }))
  })
}

function contradicts(left: Assessment, right: Assessment): boolean {
  if (
    left.availability !== 'unknown' &&
    right.availability !== 'unknown' &&
    left.availability !== right.availability
  )
    return true
  if (
    !left.policy ||
    !right.policy ||
    left.policy.policyId !== right.policy.policyId ||
    left.policy.policyVersion !== right.policy.policyVersion
  )
    return false
  return (
    (left.policyCompliance === 'compliant' && right.policyCompliance === 'noncompliant') ||
    (left.policyCompliance === 'noncompliant' && right.policyCompliance === 'compliant')
  )
}

// Check only locally sound executions. Removal is atomic because references are local.
export function consolidate(entries: readonly Execution[], diagnostics: EngineDiagnostic[]): Execution[] {
  const evidence = new Set<string>()
  const findings = new Set<string>()
  const repeated = new Set<string>()
  function record(ids: Set<string>, prefix: string, items: readonly (Evidence | Finding)[]): void {
    for (const item of items) {
      if (ids.has(item.id)) repeated.add(prefix + item.id)
      ids.add(item.id)
    }
  }
  for (const entry of entries) {
    record(evidence, 'e:', entry.result.evidence)
    record(findings, 'f:', entry.findings)
  }
  const accepted = entries.filter((entry) => {
    const { scope, capabilityId, implementationId } = entry
    const target = { scope, capabilityId, implementationId, phase: 'consolidation' } as const
    const duplicateEvidence = entry.result.evidence.some((e) => repeated.has('e:' + e.id))
    const duplicateFinding = entry.findings.some((f) => repeated.has('f:' + f.id))
    if (duplicateEvidence) diagnostics.push({ ...target, code: 'duplicate-evidence' })
    if (duplicateFinding) diagnostics.push({ ...target, code: 'duplicate-finding' })
    return !duplicateEvidence && !duplicateFinding
  })
  for (const entry of accepted) {
    const { capabilityId, scope, implementationId } = entry
    if (
      accepted.some(
        (other) =>
          other.capabilityId === capabilityId &&
          scopeKey(other.scope) === scopeKey(scope) &&
          contradicts(entry.result.assessment, other.result.assessment)
      )
    ) {
      diagnostics.push({
        scope,
        capabilityId,
        implementationId,
        phase: 'consolidation',
        code: 'conflicting-results'
      })
    }
  }
  return accepted
}

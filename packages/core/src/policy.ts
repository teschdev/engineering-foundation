// SPDX-License-Identifier: MPL-2.0
import type {
  AssessmentScope,
  Evidence,
  Policy,
  PolicyDefinition,
  PolicyEvaluation,
  Workspace,
  EvaluationId
} from '@eft/contracts'
import type { AssessmentRun, AssessmentValidators, Execution, EngineDiagnostic } from './operations.js'
import { prepare, scopeKey, snapshot, plainData } from './request.js'
import { consolidate, inconsistency, ordered } from './integrity.js'
import { byId } from './registry.js'

export type Reason = PolicyEvaluation['reasons'][number]
export interface PolicySupport {
  validators: AssessmentValidators
  definition: (value: unknown) => value is PolicyDefinition
  evaluationId: (value: unknown) => value is EvaluationId
  supports: (rule: Policy) => boolean
  known: (id: string, implementation?: string) => boolean
  historicalAbsence?: (fact: Evidence) => string | undefined
  inspect: (rule: Policy, entry: Execution, facts: readonly Evidence[]) => readonly Reason[]
}

export function safeInput(value: unknown): void {
  let count = 0
  let characters = 0
  function visit(item: unknown, depth: number): void {
    if (typeof item === 'string') characters += item.length
    if (
      characters > 64 * 1024 * 1024 ||
      depth > 64 ||
      ++count > 4000000 ||
      (typeof item === 'string' && item.length > 1048576)
    )
      throw Error('input-limit')
    if (!item || typeof item !== 'object') return
    for (const key of Object.keys(item)) {
      if (key.length > 1048576) throw Error('input-limit')
      characters += key.length
      const field = Object.getOwnPropertyDescriptor(item, key)
      if (['__proto__', 'constructor', 'prototype'].includes(key) || !field || !('value' in field))
        throw Error('unsafe-input')
      visit(field.value, depth + 1)
    }
  }
  visit(value, 0)
  if (!plainData(value)) throw Error('unsafe-input')
}

function key(item: { scope: AssessmentScope; capabilityId: string }): string {
  return JSON.stringify([scopeKey(item.scope), item.capabilityId])
}
function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length
}
function validate(
  workspace: Workspace,
  run: AssessmentRun,
  policy: PolicyDefinition,
  s: PolicySupport
): void {
  if (
    !workspace ||
    !run ||
    !Array.isArray(workspace.projects) ||
    ![run.scopes, run.capabilityIds, run.results, run.resolutions, run.diagnostics].every(Array.isArray)
  )
    throw Error('invalid-run')
  if (
    workspace.projects.length > 128 ||
    run.scopes.length > 129 ||
    run.results.length > 2064 ||
    run.resolutions.length > 2064 ||
    run.diagnostics.length > 8256 ||
    run.results.some(
      (e) =>
        !e?.result ||
        !Array.isArray(e.result.evidence) ||
        !Array.isArray(e.findings) ||
        e.result.evidence.length > 256
    )
  )
    throw Error('assessment-limit')
  const v = s.validators
  const prepared = prepare({ workspace, scopes: run.scopes, capabilityIds: run.capabilityIds }, [], v)
  if (
    run.workspaceId !== workspace.id ||
    prepared.scopes.length !== run.scopes.length ||
    prepared.capabilityIds.length !== run.capabilityIds.length ||
    !run.capabilityIds.every((id) => s.known(id))
  )
    throw Error('invalid-run')
  const scopes = new Set(run.scopes.map(scopeKey))
  function target(item: { scope: AssessmentScope; capabilityId: string }): boolean {
    return (
      v.isContext({ workspace, scope: item.scope }) &&
      scopes.has(scopeKey(item.scope)) &&
      run.capabilityIds.some((id) => id === item.capabilityId)
    )
  }
  if (policy.reference.policyId.length > 512 || policy.requirements.some((r) => r.id.length > 4096))
    throw Error('policy-id-limit')
  if (!unique(policy.requirements.map(key)) || !unique(policy.requirements.map((r) => r.id)))
    throw Error('duplicate-requirement')
  for (const r of policy.requirements) {
    if (
      !scopes.has(scopeKey(r.scope)) ||
      !s.known(r.capabilityId) ||
      r.version !== policy.reference.policyVersion ||
      !s.supports(r)
    )
      throw Error('invalid-requirement')
  }
  if (!unique(run.resolutions.map(key))) throw Error('duplicate-resolution')
  const resolutions = new Map(run.resolutions.map((r) => [key(r), r]))
  for (const r of run.resolutions) {
    if (
      !target(r) ||
      !unique(r.selected) ||
      !unique(r.candidates.map((c) => c.implementationId)) ||
      r.candidates.some(
        (c) =>
          !v.isImplementationId(c.implementationId) ||
          !s.known(r.capabilityId, c.implementationId) ||
          (c.applicability !== undefined &&
            (!v.isApplicabilityResult(c.applicability) || c.compatibility !== true))
      ) ||
      r.selected.some(
        (id) =>
          !r.candidates.some(
            (c) => c.implementationId === id && c.applicability?.applicability === 'applicable'
          )
      ) ||
      (r.reason !== undefined && r.selected.length > 0) ||
      (r.reason === 'not-applicable' &&
        (!r.candidates.some((c) => c.applicability?.applicability === 'not-applicable') ||
          r.candidates.some(
            (c) => c.compatibility !== false && c.applicability?.applicability !== 'not-applicable'
          )))
    )
      throw Error('invalid-resolution')
  }
  for (const d of run.diagnostics)
    if (
      !target(d) ||
      typeof d.code !== 'string' ||
      (d.implementationId !== undefined && !s.known(d.capabilityId, d.implementationId))
    )
      throw Error('invalid-diagnostic')
  if (!unique(run.results.map((e) => JSON.stringify([key(e), e.implementationId]))))
    throw Error('duplicate-result')
  for (const e of run.results) {
    if (
      !target(e) ||
      !resolutions.get(key(e))?.selected.includes(e.implementationId) ||
      !v.isResult(e.result) ||
      !e.findings.every((f) => v.isFinding(f))
    )
      throw Error('invalid-result')
    const error = inconsistency(e)
    if (error) throw Error(error)
  }
  const diagnostics: EngineDiagnostic[] = []
  if (consolidate([...run.results], diagnostics).length !== run.results.length)
    throw Error('duplicate-reference')
}

export function evaluatePolicy(
  workspace: Workspace,
  run: AssessmentRun,
  input: unknown,
  s: PolicySupport
): readonly PolicyEvaluation[] {
  safeInput([workspace, run, input])
  if (!s.definition(input)) throw Error('invalid-policy')
  validate(workspace, run, input, s)
  const policy = snapshot(input)
  const resolutions = new Map(run.resolutions.map((r) => [key(r), r]))
  function group<T extends { scope: AssessmentScope; capabilityId: string }>(
    items: readonly T[]
  ): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) {
      const k = key(item)
      const list = groups.get(k)
      if (list) list.push(item)
      else groups.set(k, [item])
    }
    return groups
  }
  const executions = group(run.results)
  const problems = group(run.diagnostics)
  return snapshot(
    policy.requirements
      .map((requirement): PolicyEvaluation => {
        const target = key(requirement)
        const resolution = resolutions.get(target)
        const entries = (executions.get(target) ?? []).map(ordered)
        const diagnostics = problems.get(target) ?? []
        const id = JSON.stringify([
          policy.reference.policyId,
          policy.reference.policyVersion,
          requirement.id,
          target
        ])
        if (!s.evaluationId(id)) throw Error('invalid-evaluation-id')
        const evaluationId: EvaluationId = id
        const limits = [
          ...diagnostics.map((d) => d.code),
          ...(resolution?.candidates.flatMap((c) => c.applicability?.limitations ?? []) ?? []),
          ...entries.flatMap((e) => [
            ...e.result.assessment.limitations,
            ...e.result.evidence.flatMap((f) => f.limitations),
            ...e.findings.flatMap((f) => f.limitations)
          ])
        ]
        function result(compliance: PolicyEvaluation['compliance'], ...reasons: Reason[]): PolicyEvaluation {
          return {
            id: evaluationId,
            requirement,
            policy: policy.reference,
            compliance,
            reasons: [...new Set(reasons)].sort(),
            limitations: [...new Set(limits)].sort(),
            implementationIds: entries.map((e) => e.implementationId).sort(),
            evidenceIds: entries.flatMap((e) => e.result.assessment.evidenceIds).sort(),
            findingIds: entries.flatMap((e) => e.findings.map((f) => f.id)).sort()
          }
        }
        if (requirement.requirement === 'disabled') return result('not-applicable', 'disabled')
        if (resolution?.reason === 'not-applicable') return result('not-applicable', 'outside-scope')
        if (entries.length > 1 || diagnostics.some((d) => d.code === 'conflicting-results'))
          return result('unknown', 'conflict')
        const entry = entries[0]
        if (!entry || resolution?.selected.length !== 1 || entry.result.assessment.status === 'error')
          return result('unknown', resolution?.reason === 'applicability-unknown' ? 'evidence' : 'assessment')
        const a = entry.result.assessment
        const facts = entry.result.evidence.filter(
          (e) => a.evidenceIds.includes(e.id) && !['human-confirmation', 'ai-analysis'].includes(e.type)
        )
        if (a.availability === 'unknown' && requirement.expectedAssurance === 'none')
          return result('unknown', 'evidence')
        if (!facts.length) return result('unknown', 'evidence')
        if (
          a.availability === 'missing' &&
          facts.some(
            (f) => f.payload?.absent === true && f.type === 'static-analysis' && f.limitations.length === 0
          ) &&
          a.status === 'completed' &&
          a.assurance === 'none'
        ) {
          return requirement.requirement === 'optional'
            ? result('compliant', 'optional-absent')
            : result('noncompliant', 'missing')
        }
        if (a.availability === 'missing') return result('unknown', 'evidence')
        const reasons: Reason[] = [...s.inspect(requirement, entry, facts)]
        const external = facts.filter(
          (f) =>
            f.type === 'external-state' &&
            f.description === 'mandatory-blocking' &&
            f.limitations.length === 0 &&
            f.payload?.current === true
        )
        if (requirement.expectedAssurance === 'enforced') {
          const historical = facts.flatMap((f) => s.historicalAbsence?.(f) ?? [])
          if (historical.length) {
            if (external.length || a.assurance === 'enforced') reasons.push('conflict')
            else {
              limits.push(...historical)
              reasons.push('enforcement')
            }
          } else {
            const blocked = external.some((f) => f.payload?.mandatory === true)
            const unblocked = external.some((f) => f.payload?.mandatory === false)
            if (unblocked && (blocked || a.assurance === 'enforced')) reasons.push('conflict')
            else if (unblocked) reasons.push('enforcement')
            else if (!blocked || a.assurance !== 'enforced') reasons.push('evidence')
          }
        }
        if (requirement.expectedAssurance === 'configured' && a.availability !== 'present')
          reasons.push('evidence')
        if (
          requirement.expectedAssurance === 'verified' &&
          !facts.some((f) =>
            ['static-analysis', 'external-state', 'test-result', 'command-execution'].includes(f.type)
          )
        )
          reasons.push('verification')
        const current = facts.filter(
          (f) =>
            ['command-execution', 'test-result'].includes(f.type) &&
            f.limitations.length === 0 &&
            f.payload?.current === true
        )
        if (
          (requirement.parameters.requireSuccessfulExecution &&
            new Set(current.flatMap((f) => (f.payload?.outcome === undefined ? [] : [f.payload.outcome])))
              .size > 1) ||
          (requirement.parameters.requireHealthyControl &&
            new Set(current.flatMap((f) => (f.payload?.health === undefined ? [] : [f.payload.health])))
              .size > 1)
        )
          return result('unknown', 'conflict')
        if (requirement.parameters.requireSuccessfulExecution === true) {
          if (
            !current.some((f) => f.payload?.outcome === a.executionOutcome) ||
            !['pass', 'fail'].includes(a.executionOutcome)
          )
            reasons.push('verification')
          else if (a.executionOutcome === 'fail') reasons.push('execution')
        }
        if (requirement.parameters.requireHealthyControl === true) {
          if (!current.some((f) => f.payload?.health === a.controlHealth) || a.controlHealth === 'unknown')
            reasons.push('verification')
          else if (a.controlHealth !== 'healthy') reasons.push('health')
        }
        if (reasons.includes('conflict')) return result('unknown', 'conflict')
        if (reasons.some((r) => ['configuration', 'execution', 'health', 'enforcement'].includes(r)))
          return result('noncompliant', ...reasons)
        if (reasons.length) return result('unknown', ...reasons)
        return result('compliant', 'satisfied')
      })
      .sort(byId)
  )
}

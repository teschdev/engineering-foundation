// SPDX-License-Identifier: MPL-2.0
import type {
  ChangeRecommendation as Recommendation,
  Gap,
  GapId,
  PlanId,
  PlanningDocument,
  PolicyEvaluation,
  RecommendationId,
  AssessmentScope
} from '@eft/contracts'
import { scopeKey, snapshot } from './request.js'
import { byId } from './registry.js'
import { safeInput, type Reason } from './policy.js'

type Guard<T> = (input: unknown) => input is T
export interface PlanningSupport {
  gap: Guard<GapId>
  plan: Guard<PlanId>
  recommendation: Guard<RecommendationId>
  document: Guard<PlanningDocument>
  documentation: (capability: string) => boolean
  guidance: (capability: string, action: Recommendation['action']) => string
}
type Priority = Recommendation['priority']
const priorities: Priority[] = ['high', 'medium', 'low', 'informational']
function priority(e: PolicyEvaluation, uncertain: boolean): Priority {
  switch (e.requirement.requirement) {
    case 'required':
      return uncertain ? 'medium' : 'high'
    case 'recommended':
      return uncertain ? 'low' : 'medium'
    case 'optional':
      return uncertain ? 'informational' : 'low'
    default:
      throw Error('disabled-gap')
  }
}
function classify(reason: Reason): Gap['category'] {
  switch (reason) {
    case 'missing':
      return 'control'
    case 'configuration':
    case 'execution':
    case 'health':
      return 'configuration'
    case 'enforcement':
    case 'verification':
    case 'assessment':
      return reason
    case 'evidence':
    case 'conflict':
      return 'evidence'
    default:
      throw Error('unsupported-gap')
  }
}
function actionFor(category: Gap['category']): Recommendation['action'] {
  switch (category) {
    case 'control':
      return 'configure'
    case 'configuration':
      return 'correct'
    case 'enforcement':
      return 'strengthen'
    case 'verification':
      return 'verify'
    default:
      return 'investigate'
  }
}

// Dependency ordering is descriptive. Never invoke a recommendation.
export function orderRecommendations(items: readonly Recommendation[]): Recommendation[] {
  const byKey = new Map(items.map((r) => [r.id, r]))
  const subjects = new Set<string>()
  if (byKey.size !== items.length) throw Error('duplicate-recommendation')
  for (const item of items) {
    const subject = JSON.stringify([scopeKey(item.scope), [...item.capabilityIds].sort(), item.property])
    if (subjects.has(subject)) throw Error('conflicting-recommendations')
    subjects.add(subject)
    if (!item.gapIds.length || new Set(item.dependencies).size !== item.dependencies.length)
      throw Error('invalid-recommendation')
    for (const id of item.dependencies) {
      const other = byKey.get(id)
      if (!other || id === item.id || scopeKey(other.scope) !== scopeKey(item.scope))
        throw Error('invalid-dependency')
    }
  }
  // Within medium/low, the uncertain action belongs to the stronger obligation.
  const level = (r: Recommendation): number => (r.action === 'investigate' || r.action === 'verify' ? 0 : 1)
  const pending = [...items].sort(
    (a, b) =>
      priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || level(a) - level(b) || byId(a, b)
  )
  const result: Recommendation[] = []
  while (pending.length) {
    const next = pending.findIndex((item) => item.dependencies.every((id) => !byKey.has(id)))
    const item = pending[next]
    if (!item) throw Error('cyclic-dependencies')
    pending.splice(next, 1)
    byKey.delete(item.id)
    result.push({ ...item, dependencies: [...item.dependencies].sort() })
  }
  return result
}
function identifier<T>(guard: Guard<T>, ...parts: unknown[]): T {
  const value = JSON.stringify(parts)
  if (!guard(value)) throw Error('invalid-planning-id')
  return value
}
export function composePlan(
  input: readonly PolicyEvaluation[],
  limitations: readonly string[],
  s: PlanningSupport
): PlanningDocument {
  safeInput([input, limitations])
  const evaluations = [...input].sort(byId)
  const first = evaluations[0]
  if (!first || new Set(evaluations.map((e) => e.id)).size !== evaluations.length)
    throw Error('invalid-evaluations')
  const policy = first.policy
  const workspaceId = first.requirement.scope.workspaceId
  const scopes = new Map<string, AssessmentScope>()
  const gaps: Gap[] = []
  const recommendations: Recommendation[] = []
  for (const e of evaluations) {
    const { scope, capabilityId, requirement, expectedAssurance } = e.requirement
    if (
      e.policy.policyId !== policy.policyId ||
      e.policy.policyVersion !== policy.policyVersion ||
      scope.workspaceId !== workspaceId
    )
      throw Error('mixed-context')
    scopes.set(scopeKey(scope), scope)
    if (e.compliance === 'compliant' || e.compliance === 'not-applicable') continue
    const groups = new Map<Recommendation['action'], Gap[]>()
    for (const reason of [...new Set(e.reasons)].sort()) {
      const category = classify(reason)
      const gap = { id: identifier(s.gap, e.id, reason), evaluationId: e.id, category, reason }
      gaps.push(gap)
      const action =
        s.documentation(capabilityId) && ['control', 'configuration'].includes(category)
          ? 'document'
          : actionFor(category)
      groups.set(action, [...(groups.get(action) ?? []), gap])
    }
    if (!groups.size) throw Error('unfounded-recommendation')
    for (const [action, origins] of groups) {
      const uncertain = action === 'investigate' || action === 'verify'
      const property = action === 'strengthen' ? 'enforcement' : uncertain ? action : 'control'
      const id = identifier(s.recommendation, scopeKey(scope), capabilityId, e.id, action)
      const depends =
        action === 'verify' &&
        groups.has('correct') &&
        origins.some((g) => g.reason === 'verification') &&
        e.reasons.includes('health')
      const dependencies = depends
        ? [identifier(s.recommendation, scopeKey(scope), capabilityId, e.id, 'correct')]
        : []
      recommendations.push({
        id,
        scope,
        capabilityIds: [capabilityId],
        property,
        gapIds: origins.map((g) => g.id).sort(),
        action,
        priority: priority(e, uncertain),
        priorityReason: requirement + ' ' + (uncertain ? 'needs evidence' : 'demonstrated violation'),
        dependencies,
        limitations: e.limitations,
        guidance: s.guidance(capabilityId, action),
        justification:
          capabilityId +
          ' requires ' +
          expectedAssurance +
          ' assurance. Decision grounds include ' +
          origins.map((g) => g.reason).join(', ') +
          '.',
        validation:
          'Reassess ' +
          capabilityId +
          ' in this scope and confirm the referenced requirement with sufficient evidence.'
      })
    }
  }
  // A policy version has at most one requirement per scope and capability.
  // Encode that target set directly, independent of opaque requirement IDs.
  const targets = evaluations
    .map(({ requirement }) => JSON.stringify([scopeKey(requirement.scope), requirement.capabilityId]))
    .sort()
  const id = identifier(s.plan, workspaceId, policy.policyId, policy.policyVersion, targets)
  const plan = {
    id,
    policy,
    workspaceId,
    scopes: [...scopes.keys()].sort().map((k) => scopes.get(k)),
    recommendations: orderRecommendations(recommendations),
    limitations: [...new Set([...limitations, ...evaluations.flatMap((e) => e.limitations)])].sort()
  }
  const document = { schemaVersion: '1', data: { evaluations, gaps, plan } }
  // Derived references and escaping can exceed the input budget even for valid inputs.
  safeInput(document)
  if (!s.document(document)) throw Error('invalid-plan')
  return snapshot(document)
}

// SPDX-License-Identifier: MPL-2.0
import { composePlan, safeInput, type PlanningSupport } from '@eft/core'
import type { PlanningDocument, ChangeRecommendation, PolicyDefinition } from '@eft/contracts'
import { canonical } from './canonical.js'
import { createAudit, type Audit } from './audit.js'
import { domainGuards } from './guards.js'
import { createPolicyEvaluator } from './community.js'

const questions: Readonly<Record<string, string>> = {
  'quality.type-safety': 'Resolve inheritance and verify effective compiler options with their origins.',
  'quality.lint': 'Identify the effective lint configuration and enabled rules.',
  'quality.test-coverage': 'Confirm measurement settings and obtain a current report tied to the revision.',
  'quality.unit-tests': 'Identify the runner and confirm which tests are selected.',
  'architecture.circular-dependencies':
    'Complete unresolved edges and confirm the scope of the dependency graph.',
  'architecture.module-boundaries': 'Identify applicable restrictions before assessing imports.',
  'architecture.structural-consistency': 'Confirm source declarations against the owned project layout.',
  'angular.compatibility': 'Obtain exact same-origin versions for the supported compatibility matrix.',
  'angular.template-type-safety': 'Resolve template options for each target configuration.',
  'verification.required-checks':
    'Obtain authoritative current evidence of mandatory blocking for the target branch.',
  'verification.ci': 'Identify verification jobs, triggers and suppression conditions.',
  'verification.security': 'Confirm which security checks are configured and their scope.',
  'verification.build': 'Identify the project build target and its configuration.'
}
function guidance(id: string, action: ChangeRecommendation['action']): string {
  switch (action) {
    case 'investigate':
      return questions[id] ?? 'Confirm the relevant documentation and its intended scope.'
    case 'correct':
      return (
        'Review the demonstrated mismatch for ' +
        id +
        ' against the referenced requirement and correct only the affected property.'
      )
    case 'strengthen':
      return 'Review technical blocking for ' + id + ' and close the demonstrated enforcement gap.'
    case 'verify':
      return 'Obtain attributable verification of ' + id + ' for the evaluated revision.'
    case 'document':
      return 'Record the missing guidance for ' + id + ' in the existing documentation.'
    case 'configure':
      return 'Establish the missing ' + id + ' control using the existing project tooling where possible.'
  }
}
export interface Planner {
  auditAndPlan: (
    root: string,
    selection: 'community' | PolicyDefinition
  ) => Promise<{ audit: Audit; document: PlanningDocument }>
  plan: (audit: Audit, selection: unknown) => PlanningDocument
  community: (audit: Audit) => PolicyDefinition
  validate: (document: unknown, audit: Audit, selection: unknown) => boolean
}
export function createPlanner(schema: object): Planner {
  const evaluator = createPolicyEvaluator(schema)
  const { guard } = domainGuards(schema)
  const support: PlanningSupport = {
    gap: guard('GapId'),
    plan: guard('PlanId'),
    recommendation: guard('RecommendationId'),
    document: guard('PlanningDocument'),
    guidance,
    documentation: (id) => id.startsWith('documentation.')
  }
  function plan(audit: Audit, selection: unknown): PlanningDocument {
    safeInput(audit)
    if (!audit.workspace || !audit.run) throw Error('assessment-unavailable')
    return composePlan(evaluator.evaluate(audit.workspace, audit.run, selection), audit.limitations, support)
  }
  function community(audit: Audit): PolicyDefinition {
    safeInput(audit)
    if (!audit.workspace) throw Error('workspace-unavailable')
    return evaluator.community(audit.workspace)
  }
  function validate(document: unknown, audit: Audit, selection: unknown): boolean {
    safeInput(document)
    if (!support.document(document)) return false
    // Recompute solely from validated observations to check every link and derived value.
    return canonical(document) === canonical(plan(audit, selection))
  }
  const collect = createAudit(schema)
  async function auditAndPlan(
    root: string,
    selection: 'community' | PolicyDefinition
  ): Promise<{ audit: Audit; document: PlanningDocument }> {
    const audit = await collect(root)
    return { audit, document: plan(audit, selection === 'community' ? community(audit) : selection) }
  }
  return { plan, community, validate, auditAndPlan }
}

// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createPlanner } from '../../packages/assessment/src/index.js'
import { domainGuards } from '../../packages/assessment/src/guards.js'
import type { Workspace, AssessmentScope } from '../../packages/contracts/src/index.js'
import { fixture } from '../m4/fixture.js'

const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const planner = createPlanner(schema)

test.each(['config', 'probe', 'both'] as const)(
  'P1 incomplete inventory with blocked %s',
  async (blocker) => {
    const root = fixture({
      'package.json': { dependencies: { typescript: '5.8.2', '@angular/core': '19.2.0' } },
      'tsconfig.json': {
        compilerOptions: { strict: true },
        angularCompilerOptions: { strictTemplates: true }
      },
      'hidden.json': {
        compilerOptions: { strict: false },
        angularCompilerOptions: { strictTemplates: false }
      }
    })
    if (blocker !== 'probe') symlinkSync('hidden.json', join(root, 'tsconfig.app.json'))
    if (blocker !== 'config') {
      mkdirSync(join(root, 'node_modules'))
      symlinkSync('missing', join(root, 'node_modules', 'eslint'))
    }
    const { audit, document } = await planner.auditAndPlan(root, 'community')
    for (const id of ['quality.type-safety', 'angular.template-type-safety']) {
      const observed = audit.run?.results.find((r) => r.capabilityId === id)?.result.assessment
      expect(observed?.limitations).toContain('unsafe-path')
      const decision = document.data.evaluations.find((e) => e.requirement.capabilityId === id)
      expect.soft(decision?.compliance, id).toBe(blocker === 'probe' ? 'compliant' : 'unknown')
    }
  }
)

test('P2 accepted 128-project plan round trips with 384 long requirement IDs', () => {
  const workspace: unknown = {
    id: 'w',
    name: 'multi',
    location: '.',
    technologies: [],
    projects: Array.from({ length: 128 }, (_, i) => ({
      id: 'p' + i,
      name: 'app' + i,
      relativePath: 'p' + i,
      relationships: [],
      technologies: []
    }))
  }
  const valid = domainGuards(schema).guard<Workspace>('Workspace')
  if (!valid(workspace)) throw Error('invalid fixture')
  const scopes: AssessmentScope[] = workspace.projects.map((p) => ({
    kind: 'project',
    workspaceId: workspace.id,
    projectId: p.id
  }))
  const source = {
    workspace,
    limitations: [],
    run: {
      workspaceId: workspace.id,
      scopes,
      capabilityIds: [],
      resolutions: [],
      results: [],
      diagnostics: []
    }
  }
  const base = planner.community(source)
  const requirements = base.requirements
    .filter((r) => ['quality.lint', 'quality.unit-tests', 'verification.build'].includes(r.capabilityId))
    .map((r, i) => ({ ...r, id: 'x'.repeat(4000) + i, requirement: 'disabled' }))
  expect(requirements).toHaveLength(384)
  const selection = { ...base, reference: { ...base.reference, policyId: 'large' }, requirements }
  const result = planner.plan(source, selection)
  expect.soft(result.data.plan.id.length).toBeLessThanOrEqual(1048576)
  expect(planner.validate(JSON.parse(JSON.stringify(result)), source, selection)).toBe(true)
}, 15000)

test('P2 reject expansion beyond the validation budget before returning a document', () => {
  const input: unknown = {
    id: 'w',
    name: 'large',
    location: '.',
    technologies: [],
    projects: [
      { id: 'p'.repeat(530000), name: 'app', relativePath: 'app', relationships: [], technologies: [] }
    ]
  }
  const valid = domainGuards(schema).guard<Workspace>('Workspace')
  if (!valid(input)) throw Error('invalid fixture')
  const scopes: AssessmentScope[] = input.projects.map((p) => ({
    kind: 'project',
    workspaceId: input.id,
    projectId: p.id
  }))
  const source = {
    workspace: input,
    limitations: [],
    run: { workspaceId: input.id, scopes, capabilityIds: [], resolutions: [], results: [], diagnostics: [] }
  }
  const base = planner.community(source)
  const requirements = base.requirements
    .filter((r) => ['quality.lint', 'quality.unit-tests'].includes(r.capabilityId))
    .map((r, i) => ({ ...r, id: String(i), requirement: 'disabled' }))
  const selection = { ...base, reference: { ...base.reference, policyId: 'oversized' }, requirements }
  expect(() => planner.plan(source, selection)).toThrow('input-limit')
})

test.each(['complete', 'blocked', 'probe', 'negative'] as const)(
  'P2 generic verified policy and specific flags with %s configuration',
  async (context) => {
    const enabled = context !== 'negative'
    const root = fixture({
      'package.json': { dependencies: { typescript: '5.8.2', '@angular/core': '19.2.0' } },
      'tsconfig.json': {
        compilerOptions: { strict: enabled },
        angularCompilerOptions: { strictTemplates: enabled }
      }
    })
    if (context === 'blocked' || context === 'negative')
      symlinkSync('tsconfig.json', join(root, 'tsconfig.app.json'))
    if (context === 'probe') {
      mkdirSync(join(root, 'node_modules'))
      symlinkSync('missing', join(root, 'node_modules', 'eslint'))
    }
    const { audit, document } = await planner.auditAndPlan(root, 'community')
    const base = planner.community(audit)
    const ids = ['quality.type-safety', 'angular.template-type-safety']
    const generic = planner.plan(audit, {
      ...base,
      reference: { ...base.reference, policyId: 'generic' },
      requirements: base.requirements
        .filter((r) => ids.includes(r.capabilityId))
        .map((r) => ({ ...r, expectedAssurance: 'verified', parameters: {} }))
    })
    const incomplete = context === 'blocked' || context === 'negative'
    for (const id of ids) {
      const specific = document.data.evaluations.find((e) => e.requirement.capabilityId === id)
      const decision = generic.data.evaluations.find((e) => e.requirement.capabilityId === id)
      expect(specific?.compliance).toBe(!enabled ? 'noncompliant' : incomplete ? 'unknown' : 'compliant')
      if (!enabled) expect(specific?.reasons).toContain('configuration')
      expect.soft(decision?.compliance, id).toBe(incomplete ? 'unknown' : 'compliant')
      if (incomplete) expect.soft(decision?.reasons, id).toContain('evidence')
    }
  }
)

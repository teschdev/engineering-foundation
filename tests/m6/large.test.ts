// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { createPlanner, official } from '../../packages/assessment/src/index.js'
import { domainGuards } from '../../packages/assessment/src/guards.js'
import type { AssessmentScope, Workspace, CapabilityId } from '../../packages/contracts/src/index.js'
import { render, validator } from '../../packages/reporting/src/index.js'
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const planner = createPlanner(schema)
const validate = validator(schema, JSON.parse(readFileSync('schemas/v1/report.schema.json', 'utf8')))
test('report envelope around 128-project plan round trips with 384 long requirement IDs', () => {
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
  const checks = official.filter((c) =>
    ['quality.lint', 'quality.unit-tests', 'verification.build'].includes(c.id)
  )
  const guard = domainGuards(schema).guard<CapabilityId>('CapabilityId')
  const ids = checks.map((c) => c.id).filter(guard)
  const all: AssessmentScope[] = [{ kind: 'workspace', workspaceId: workspace.id }, ...scopes]
  const source = {
    workspace,
    limitations: [],
    run: {
      workspaceId: workspace.id,
      scopes: all,
      capabilityIds: ids,
      resolutions: all.flatMap((scope) =>
        ids.map((capabilityId) => ({
          scope,
          capabilityId,
          candidates: [],
          selected: [],
          reason: 'no-implementation' as const
        }))
      ),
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
  const output = render(
    {
      command: 'plan',
      document: result,
      policy: result.data.plan.policy,
      audit: source,
      catalog: checks.map((c) => ({ ...c, number: c.layer === 'verification' ? 3 : 2 })),
      filters: {}
    },
    'json',
    '0.1.0',
    validate
  )
  const decoded = validate(JSON.parse(output))
  if (decoded.command !== 'plan') throw Error()
  expect(planner.validate(decoded.result.document, source, selection)).toBe(true)
}, 30000)

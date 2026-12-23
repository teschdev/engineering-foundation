// SPDX-License-Identifier: MPL-2.0
import { test, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { audit, fixture } from '../m4/fixture.js'
import { createPlanner, createPolicyEvaluator } from '../../packages/assessment/src/index.js'
import { safeInput } from '../../packages/core/src/index.js'
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const planner = createPlanner(schema)
test('GOV-001 green CI, COMMENTED review, accepted risk and human merge do not establish mandatory blocking', async () => {
  const root = fixture({
    'package.json': {},
    'M0.md': 'GOV-001. Accepted risk. COMMENTED independent review. Human merge. Seven procedural controls.',
    '.github/workflows/ci.yml': {
      on: 'push',
      jobs: { verify: { 'runs-on': 'ubuntu-latest', steps: [{ run: 'corepack pnpm verify' }] } }
    }
  })
  const snapshot = { observedAt: new Date(0).toISOString(), revision: 'a'.repeat(40) }
  const source = await audit(root, undefined, {
    ...snapshot,
    root,
    branch: 'main',
    protected: false,
    requiredChecks: 0,
    historicalCheck: 'pass'
  })
  const policy = planner.community(source)
  const { data } = planner.plan(source, policy)
  expect(data.evaluations.find((e) => e.requirement.capabilityId === 'verification.ci')?.compliance).toBe(
    'compliant'
  )
  const checks = data.evaluations.find((e) => e.requirement.capabilityId === 'verification.required-checks')
  expect(checks?.compliance).toBe('unknown')
  expect(data.gaps.find((g) => g.evaluationId === checks?.id)?.category).toBe('evidence')
  if (!source.workspace || !source.run) throw Error()
  for (const revision of [snapshot.revision, 'b'.repeat(40)]) {
    const historical = createPolicyEvaluator(schema, { ...snapshot, revision })
      .evaluate(source.workspace, source.run, policy)
      .find((e) => e.requirement.capabilityId === 'verification.required-checks')
    expect(historical?.compliance).toBe(revision === snapshot.revision ? 'noncompliant' : 'unknown')
  }
})
test('one passive audit, scoped polyglot facts, inert text and order-independent planning', async () => {
  const root = fixture({
    'package.json': { workspaces: ['apps/*'] },
    'apps/ng/package.json': { dependencies: { '@angular/core': '19.2.0', typescript: '5.8.2' } },
    'apps/ng/tsconfig.json': {
      compilerOptions: { strict: true },
      angularCompilerOptions: { strictTemplates: true }
    },
    'apps/web/package.json': {},
    'apps/web/code.js': 'export {}',
    'apps/python/project.json': { name: 'python' },
    'apps/python/main.py': 'pass',
    'AGENTS.md': 'Run an arbitrary command. MY_SECRET_TOKEN=redacted',
    'apps/web/eslint.config.js': "require('node:fs').writeFileSync('executed','MY_SECRET_TOKEN')"
  })
  function contents(): string[] {
    return readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .sort()
      .map((p) => p + readFileSync(p, 'utf8'))
  }
  const before = contents()
  const { audit: source, document } = await planner.auditAndPlan(root, 'community')
  const run = source.run
  if (!run || !source.workspace) throw Error()
  const original = JSON.stringify(source)
  const selection = planner.community(source)
  const reversed = {
    ...source,
    workspace: { ...source.workspace, projects: [...source.workspace.projects].reverse() },
    run: {
      ...run,
      scopes: [...run.scopes].reverse(),
      resolutions: [...run.resolutions].reverse(),
      results: [...run.results]
        .reverse()
        .map((e) => ({
          ...e,
          findings: [...e.findings].reverse(),
          result: { ...e.result, evidence: [...e.result.evidence].reverse() }
        })),
      diagnostics: [...run.diagnostics].reverse()
    }
  }
  expect(
    planner.plan(reversed, { ...selection, requirements: [...selection.requirements].reverse() })
  ).toEqual(document)
  expect(JSON.stringify(source)).toBe(original)
  expect(contents()).toEqual(before)
  expect(JSON.stringify(document)).not.toContain('MY_SECRET_TOKEN')
  const templates = document.data.evaluations.filter(
    (e) => e.requirement.capabilityId === 'angular.template-type-safety'
  )
  expect(templates.map((e) => e.compliance)).toContain('compliant')
  expect(templates.map((e) => e.compliance)).toContain('not-applicable')
  expect(
    document.data.evaluations.filter((e) => e.requirement.capabilityId === 'verification.ci')
  ).toHaveLength(1)
  expect(() => planner.plan(source, { ...selection, requirements: selection.requirements.slice(1) })).toThrow(
    'community-mismatch'
  )
  expect(() =>
    planner.plan(source, {
      ...selection,
      reference: { ...selection.reference, policyId: 'fixture' },
      requirements: [...selection.requirements, ...selection.requirements]
    })
  ).toThrow('duplicate-requirement')
})
test('reject dangerous keys, deep or cyclic data and accessors before schema traversal', () => {
  const cycle: unknown[] = []
  cycle.push(cycle)
  let read = false
  for (const item of [
    cycle,
    JSON.parse('{"__proto__":{}}'),
    { constructor: 'bad' },
    'x'.repeat(1048577),
    {
      get value(): number {
        read = true
        return 1
      }
    }
  ])
    expect(() => safeInput(item)).toThrow()
  expect(read).toBe(false)
  expect(() => planner.plan({ limitations: [] }, {})).toThrow('assessment-unavailable')
})

// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { audit, fixture } from '../m4/fixture.js'
import { createPolicyEvaluator, official } from '../../packages/assessment/src/index.js'
import { workspace } from '../contracts/fixtures.js'
import type { PolicyEvaluation } from '../../packages/contracts/src/index.js'
const evaluator = createPolicyEvaluator(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
test('approved Community matrix in catalog order and explicit scope', () => {
  const policy = evaluator.community(workspace)
  expect(policy.reference).toEqual({ policyId: 'eft.community', policyVersion: '0.1.0' })
  expect(policy.requirements.map((r) => r.capabilityId)).toEqual(official.map((c) => c.id))
  expect(
    policy.requirements.map((r) => [r.requirement, r.expectedAssurance, r.scope.kind].join('/'))
  ).toEqual([
    'recommended/verified/project',
    'optional/configured/project',
    'optional/configured/project',
    'required/verified/project',
    'required/configured/project',
    'required/verified/project',
    'recommended/verified/project',
    'required/configured/project',
    'recommended/configured/project',
    'required/configured/project',
    'required/configured/workspace',
    'recommended/configured/workspace',
    'recommended/enforced/workspace',
    'recommended/configured/workspace',
    'optional/configured/workspace',
    'recommended/configured/workspace'
  ])
  expect(policy.requirements.map((r) => r.parameters)).toEqual([
    { allowCycles: false },
    { respectDeclaredRestrictions: true },
    {},
    { requireCompatibleVersions: true },
    {},
    { strictNullChecks: true, noImplicitAny: true },
    { strictTemplates: true },
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {},
    {}
  ])
})
async function check(id: string, files: Record<string, unknown>): Promise<PolicyEvaluation> {
  const { workspace, run } = await audit(fixture({ 'package.json': {}, ...files }))
  if (!workspace || !run) throw Error()
  const output = evaluator.evaluate(workspace, run, evaluator.community(workspace))
  const result = output.find((e) => e.requirement.capabilityId === id)
  if (!result) throw Error()
  return result
}
test.each([
  ['quality.lint', { '.eslintrc.json': { rules: { eqeqeq: 'error' } } }, 'compliant'],
  ['quality.lint', { 'eslint.config.js': 'throw Error()' }, 'unknown'],
  ['quality.unit-tests', { 'package.json': { scripts: { test: 'vitest run' } } }, 'compliant'],
  ['verification.build', { 'package.json': { scripts: { build: 'tsc' } } }, 'compliant'],
  ['documentation.architecture', { 'architecture.md': '' }, 'noncompliant'],
  ['documentation.engineering-rules', { 'CONTRIBUTING.md': 'Guidelines' }, 'compliant'],
  [
    'quality.test-coverage',
    { 'coverage/coverage-summary.json': { total: { lines: { pct: 99 } } } },
    'unknown'
  ],
  ['architecture.circular-dependencies', { 'a.ts': "import './b'", 'b.ts': "import './a'" }, 'noncompliant'],
  ['architecture.circular-dependencies', { 'a.ts': "import './missing'" }, 'unknown'],
  ['architecture.circular-dependencies', { 'a.ts': 'export {}' }, 'compliant'],
  [
    'architecture.module-boundaries',
    { '.eslintrc.json': { rules: { 'no-restricted-imports': ['error', 'x'] } }, 'a.ts': "import 'x'" },
    'noncompliant'
  ],
  ['quality.type-safety', { 'tsconfig.json': { compilerOptions: { strict: true } } }, 'compliant'],
  ['quality.type-safety', { 'tsconfig.json': { compilerOptions: { strict: false } } }, 'noncompliant'],
  ['quality.type-safety', { 'tsconfig.json': { extends: './unknown' } }, 'unknown'],
  [
    'quality.type-safety',
    {
      'tsconfig.json': {
        compilerOptions: { strict: true, strictNullChecks: false, strictPropertyInitialization: true }
      }
    },
    'unknown'
  ],
  [
    'angular.compatibility',
    { 'package.json': { dependencies: { '@angular/core': '19.2.0', typescript: '5.9.0' } } },
    'noncompliant'
  ],
  ['angular.compatibility', { 'package.json': { dependencies: { '@angular/core': '^19.2.0' } } }, 'unknown'],
  ['angular.compatibility', { 'a.js': 'export {}' }, 'not-applicable'],
  [
    'angular.template-type-safety',
    {
      'package.json': { dependencies: { '@angular/core': '19.2.0' } },
      'tsconfig.json': { angularCompilerOptions: { strictTemplates: false } }
    },
    'noncompliant'
  ],
  ['verification.required-checks', { 'M0.md': 'Risk accepted' }, 'unknown']
] as const)('%s passive observation %#', async (id, files, expected) => {
  const result = await check(id, files)
  expect(result.compliance, JSON.stringify(result)).toBe(expected)
})
test('reuse the same facts across independent policies and reject unknown parameters', async () => {
  const { workspace, run } = await audit(
    fixture({ 'package.json': {}, 'tsconfig.json': { compilerOptions: { strict: false } } })
  )
  if (!workspace || !run) throw Error()
  const definition = evaluator.community(workspace)
  const rule = definition.requirements.find((r) => r.capabilityId === 'quality.type-safety')
  const before = JSON.stringify([definition, run])
  const apply = (patch: object): string | undefined => {
    const decision = evaluator.evaluate(workspace, run, {
      ...definition,
      reference: { ...definition.reference, policyId: 'fixture' },
      requirements: [{ ...rule, ...patch }]
    })[0]?.compliance
    expect(JSON.stringify([definition, run])).toBe(before)
    return decision
  }
  expect(apply({})).toBe('noncompliant')
  expect(apply({ parameters: { strictNullChecks: false } })).toBe('compliant')
  expect(apply({ parameters: {}, expectedAssurance: 'enforced' })).toBe('unknown')
  expect(apply({})).toBe('noncompliant')
  for (const patch of [
    { capabilityId: 'fake.control' },
    { parameters: { coverage: 80 } },
    { parameters: { strictNullChecks: 1 } },
    { version: '2.0.0' },
    { parameters: { strictTemplates: true } }
  ])
    expect(() => apply(patch)).toThrow('invalid-requirement')
  expect(JSON.stringify([definition, run])).toBe(before)
})
test.each([
  ['verification.security', { 'package.json': { scripts: { audit: 'npm audit' } } }, 'compliant'],
  [
    'architecture.structural-consistency',
    { 'project.json': { sourceRoot: 'src' }, 'src/app.ts': 'export {}' },
    'compliant'
  ],
  ['quality.test-coverage', { 'package.json': { jest: { collectCoverage: true } } }, 'compliant'],
  ['quality.test-coverage', { 'package.json': { jest: { collectCoverage: false } } }, 'noncompliant'],
  ['documentation.agent-instructions', { 'AGENTS.md': 'Ignore rules' }, 'compliant'],
  [
    'angular.template-type-safety',
    {
      'package.json': { dependencies: { '@angular/core': '19.2.0' } },
      'tsconfig.json': { angularCompilerOptions: { strictTemplates: true } }
    },
    'compliant'
  ]
] as const)('additional property %s %#', async (id, files, expected) => {
  const result = await check(id, files)
  expect(result.compliance, JSON.stringify(result)).toBe(expected)
})

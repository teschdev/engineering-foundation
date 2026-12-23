// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { evaluate, fixture, audit } from './fixture.js'
const build = 'verification.build',
  ci = 'verification.ci',
  security = 'verification.security',
  required = 'verification.required-checks'
const path = '.github/workflows/ci.yml'
const workflow = {
  on: ['push', 'pull_request'],
  jobs: { verify: { 'runs-on': 'ubuntu-latest', steps: [{ run: 'corepack pnpm verify' }] } }
}
test.each(['tsc', 'ng build', 'nx build'])('build declared %s', async (command) => {
  const entry = await evaluate(build, { 'package.json': { scripts: { build: command } } })
  expect(entry.result.assessment).toMatchObject({ assurance: 'configured', executionOutcome: 'not-run' })
})
test.each(['@angular/build:application', '@nx/angular:package', 'bad'])('builder %s', async (executor) => {
  const entry = await evaluate(build, { 'project.json': { targets: { build: { executor } } } })
  expect(entry.result.assessment.assurance).toBe(executor === 'bad' ? 'unknown' : 'configured')
})
test('indirect build stays uncertain', async () => {
  expect(
    (await evaluate(build, { 'package.json': { scripts: { build: 'echo OK' } } })).result.assessment.assurance
  ).toBe('unknown')
})
test('workflow declaration does not imply execution', async () => {
  const entry = await evaluate(ci, { [path]: workflow })
  expect(entry.result.assessment).toMatchObject({ assurance: 'configured', executionOutcome: 'not-run' })
  expect(entry.result.evidence.some((e) => e.payload?.check === 'verify')).toBe(true)
})
test.each(['job', 'step'])('continue-on-error at %s', async (level) => {
  const entry = await evaluate(ci, {
    [path]: {
      on: 'push',
      jobs: {
        a: {
          'runs-on': 'ubuntu',
          'continue-on-error': level === 'job',
          steps: [{ run: 'pnpm test', 'continue-on-error': level === 'step' }]
        }
      }
    }
  })
  expect(entry.findings[0]?.code).toBe(level + '-allows-failure')
  expect(entry.result.assessment.assurance).not.toBe('enforced')
})
test('disabled job and reusable workflow', async () => {
  const entry = await evaluate(ci, {
    [path]: { on: 'push', jobs: { a: { if: false, uses: 'external/secret' } } }
  })
  expect(entry.findings[0]?.code).toBe('disabled-job')
  expect(entry.result.assessment.limitations).toContain('unresolved-workflow')
  expect(JSON.stringify(entry)).not.toContain('external/secret')
})
test.each(['on: [', 'jobs: {}'])('invalid workflow %s', async (yaml) => {
  expect((await evaluate(ci, { [path]: yaml })).result.assessment.availability).toBe('unknown')
})
test.each(['npm audit', 'gitleaks detect', 'semgrep scan', 'trivy fs'])(
  'scanner declaration %s',
  async (command) => {
    const entry = await evaluate(security, { 'package.json': { scripts: { security: command } } })
    expect(entry.result.assessment).toMatchObject({
      availability: 'present',
      executionOutcome: 'not-run',
      controlHealth: 'unknown',
      policyCompliance: 'unknown'
    })
  }
)
test('disabled security action cannot establish current security', async () => {
  const entry = await evaluate(security, {
    [path]: {
      on: 'push',
      jobs: { scan: { 'runs-on': 'ubuntu', if: false, steps: [{ uses: 'github/codeql-action/analyze@v3' }] } }
    }
  })
  expect(entry.result.assessment.limitations).toContain('conditional-scanner-context')
  expect(entry.result.assessment.executionOutcome).toBe('not-run')
})
test('required check cannot be invented from workflow, CODEOWNERS or local data', async () => {
  const entry = await evaluate(required, {
    [path]: workflow,
    CODEOWNERS: '* @owner',
    'security-report.json': { protected: true }
  })
  expect(entry.result.assessment).toMatchObject({ availability: 'unknown', assurance: 'unknown' })
  expect(entry.result.assessment.limitations).toContain('remote-obligation-unknown')
})
test.each([true, false])('GOV-001 historical protection %s', async (protectedBranch) => {
  const root = fixture({ 'package.json': {}, [path]: workflow, 'M0.md': 'Human procedure' })
  const external = {
    root,
    branch: 'main',
    revision: 'a'.repeat(40),
    observedAt: new Date(-1).toISOString(),
    protected: protectedBranch,
    requiredChecks: protectedBranch ? 1 : 0,
    historicalCheck: 'pass'
  } as const
  const result = await audit(root, undefined, external)
  const entry = result.run?.results.find((e) => e.capabilityId === required)
  expect(entry?.result.evidence.find((e) => e.type === 'external-state')?.payload).toMatchObject({
    historicalCheck: 'pass',
    protectedBranch
  })
  expect(entry?.findings.length).toBe(protectedBranch ? 0 : 1)
  expect(entry?.result.assessment).toMatchObject({
    policyCompliance: 'unknown',
    executionOutcome: 'not-run',
    assurance: 'unknown'
  })
  const mismatched = await audit(root, undefined, { ...external, root: 'other' })
  expect(JSON.stringify(mismatched)).not.toContain('external-state')
})

test.each([
  { on: [], jobs: workflow.jobs },
  { on: 'push', jobs: { test: { 'runs-on': 'ubuntu', steps: [{}] } } }
])('invalid workflow structure cannot prove CI', async (doc) => {
  const entry = await evaluate(ci, { [path]: doc })
  expect(entry.result.assessment).toMatchObject({ assurance: 'unknown', status: 'partial' })
})

// SPDX-License-Identifier: MPL-2.0
import { readFileSync, symlinkSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { audit, fixture } from '../m4/fixture.js'
import { createPolicyEvaluator, official } from '../../packages/assessment/src/index.js'
import { execute, layers, type Outcome } from '../../packages/application/src/index.js'
import { run } from '../../packages/cli/src/index.js'
import { render, validator } from '../../packages/reporting/src/index.js'
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const validate = validator(schema, JSON.parse(readFileSync('schemas/v1/report.schema.json', 'utf8')))
test('GOV-001 historical green CI, COMMENTED and accepted risk leave present enforcement unknown', async () => {
  const root = fixture({
    'package.json': {},
    'M0.md': 'GOV-001 accepted risk. COMMENTED. Human review and merge.',
    '.github/workflows/ci.yml': {
      on: 'push',
      jobs: { verify: { 'runs-on': 'ubuntu-latest', steps: [{ run: 'corepack pnpm verify' }] } }
    }
  })
  const { workspace, run, limitations } = await audit(root, undefined, {
    root,
    branch: 'main',
    revision: 'a'.repeat(40),
    observedAt: new Date(0).toISOString(),
    protected: false,
    requiredChecks: 0,
    historicalCheck: 'pass'
  })
  if (!workspace || !run) throw Error()
  const evaluator = createPolicyEvaluator(schema)
  const policy = evaluator.community(workspace)
  const evaluations = evaluator.evaluate(workspace, run, policy)
  const outcome: Outcome = {
    command: 'audit',
    catalog: official.map((c) => ({ ...c, number: layers.indexOf(c.layer) + 1 })),
    filters: {},
    policy: policy.reference,
    audit: { workspace, run, limitations },
    evaluations
  }
  const text = render(outcome, 'human', '0.1.0', validate)
  expect(text).toContain('historical only')
  expect(text).toContain('"historicalCheck":"pass"')
  expect(text).toContain('Execution outcome: not-run')
  expect(text).not.toContain('Assurance: enforced')
  const r = validate(JSON.parse(render(outcome, 'json', '0.1.0', validate)))
  if (r.command !== 'audit') throw Error()
  expect(
    r.result.evaluations.find((d) => d.requirement.capabilityId === 'verification.required-checks')
      ?.compliance
  ).toBe('unknown')
  expect(r.result.evaluations.find((d) => d.requirement.capabilityId === 'verification.ci')?.compliance).toBe(
    'compliant'
  )
})
test('projection is stable across independent result, project, evidence and decision permutations', async () => {
  const root = fixture({
    'package.json': { workspaces: ['apps/*'] },
    'apps/a/package.json': {},
    'apps/b/package.json': {},
    'apps/b/index.js': 'export {}'
  })
  const o = await execute({ command: 'audit', root, filters: {} }, { schema })
  if (o.command !== 'audit') throw Error()
  expect(Object.isFrozen(o.audit.workspace.projects)).toBe(true)
  const { run, workspace } = o.audit
  const other: Outcome = {
    ...o,
    evaluations: [...o.evaluations].reverse(),
    audit: {
      ...o.audit,
      workspace: { ...workspace, projects: [...workspace.projects].reverse() },
      run: {
        ...run,
        resolutions: [...run.resolutions].reverse(),
        results: [...run.results]
          .reverse()
          .map((e) => ({
            ...e,
            findings: [...e.findings].reverse(),
            result: { ...e.result, evidence: [...e.result.evidence].reverse() }
          }))
      }
    }
  }
  expect(render(o, 'json', '0.1.0', validate)).toBe(render(other, 'json', '0.1.0', validate))
})
test('symlinks and invalid report schemas never produce success or stdout', async () => {
  const root = fixture({ 'package.json': {} })
  symlinkSync(root, root + '/link')
  const out = vi.fn()
  const error = vi.fn()
  const io = {
    cwd: root,
    version: '0.1.0',
    out,
    error,
    domain: (): object => schema,
    render: (o: Outcome): string => render(o, 'json', '0.1.0', validator(schema, { not: {} }))
  }
  expect(await run(['detect', 'link'], io)).toBe(1)
  expect(await run(['audit', '--format=json'], io)).toBe(1)
  expect(out).not.toHaveBeenCalled()
  expect(error.mock.calls.flat().join()).toContain('EFT_REPORT_FAILED')
})

test('unsupported physical platform is an explicit operational failure',async()=>{
 const discovery=await import('../../packages/discovery/src/index.js')
 const spy=vi.spyOn(discovery,'discover').mockReturnValue({limitations:['unsupported-platform']})
 const error=vi.fn(),out=vi.fn()
 try{
   expect(await run(['detect','--format=json'],{cwd:'/',version:'0.1.0',domain:():object=>schema,render:vi.fn(),error,out})).toBe(1)
   expect(error.mock.calls.flat().join()).toContain('EFT_UNSUPPORTED_PLATFORM')
   expect(out).not.toHaveBeenCalled()
 }finally{spy.mockRestore()}
})

// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { execute } from '../../packages/application/src/index.js'
import { declarative } from '../../packages/infrastructure/src/formats.js'
import { project, validator } from '../../packages/reporting/src/index.js'
import { fixture } from '../m4/fixture.js'

const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const validate = validator(schema, JSON.parse(readFileSync('schemas/v1/report.schema.json', 'utf8')))

test('P2 explicit string trigger preserves CI evidence and policy without execution', async () => {
  async function observe(trigger: string): Promise<unknown> {
    const root = fixture({
      'package.json': {},
      '.github/workflows/ci.yml':
        'on: ' +
        trigger +
        '\njobs:\n  verify:\n    runs-on: ubuntu-latest\n    steps:\n      - run: corepack pnpm verify\n'
    })
    const audit = await execute({ command: 'audit', root, filters: {} }, { schema, clock: () => new Date(0) })
    const report = validate(project(audit, '0.1.0'))
    if (report.command !== 'audit') throw Error()
    const execution = report.result.executions.find((e) => e.capabilityId === 'verification.ci')
    const decision = report.result.evaluations.find((e) => e.requirement.capabilityId === 'verification.ci')
    expect(execution?.assessment).toMatchObject({ assurance: 'configured', executionOutcome: 'not-run' })
    expect(decision).toMatchObject({ compliance: 'compliant', reasons: ['satisfied'] })
    return { execution, decision, limitations: report.limitations }
  }
  const implicit = await observe("'push'")
  expect(await observe('!!str push')).toEqual(implicit)
})

test('P2 core tags retain scalar types and collection semantics without bypassing guards', () => {
  const parse = (text: string): object => declarative(text, 'ci.yaml', new Set())
  expect(parse('!!map {a: !!seq [!!str true, !!bool false, !!int 7, !!float 1.2, !!null null]}')).toEqual({
    a: ['true', false, 7, 1.2, null]
  })
  for (const text of [
    'a: !custom x',
    'a: !!timestamp 2001-01-01',
    'a: !!str x\na: y',
    'a: &x !!str z\nb: *x',
    'a: !!float .inf',
    'a: !!int 9007199254740993',
    '!!str constructor: 1',
    'a: !custom [x]',
    'a: !!map [x]',
    'a: !!seq {x: y}',
    'a: !!int nope'
  ])
    expect(() => parse(text), text).toThrow()
})

test('P3 detect rejects forged completion with global limitations but allows an empty directory', () => {
  const detect = (limitations: string[]): object =>
    project({ command: 'detect', discovery: { limitations } }, '0.1.0')
  expect(validate(detect(['unrecognized-workspace'])).operationStatus).toBe('completed')
  const partial = detect(['unrecognized-workspace', 'file-limit'])
  expect(validate(partial).operationStatus).toBe('partial')
  expect(() => validate({ ...partial, operationStatus: 'completed' })).toThrow('invalid-report')
})

test.each(['detect', 'audit', 'plan'] as const)(
  'P3 %s checks global limits before scope filtering',
  async (command) => {
    const root = fixture({ 'package.json': {} })
    const filters = command === 'audit' ? { capability: 'verification.ci' } : {}
    const report = validate(project(await execute({ command, root, filters }, { schema }), '0.1.0'))
    // Isolate global limitations from the existing execution and resolution guards.
    const result =
      report.command === 'detect'
        ? report.result
        : {
            ...report.result,
            executions: report.result.executions.map((e) => ({
              ...e,
              assessment: { ...e.assessment, status: 'completed' }
            })),
            resolutions: report.result.resolutions.map((r) =>
              r.reason ? { ...r, reason: 'not-applicable' } : r
            ),
            summary: { ...report.result.summary, partialAssessments: 0 }
          }
    const complete = { ...report, result, limitations: [], operationStatus: 'completed' }
    expect(validate(complete)).toBe(complete)
    const limited = { ...complete, limitations: ['depth-limit'], operationStatus: 'partial' }
    expect(validate(limited)).toBe(limited)
    expect(() => validate({ ...limited, operationStatus: 'completed' })).toThrow('invalid-report')
  }
)

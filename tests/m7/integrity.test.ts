// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { fixture } from '../m4/fixture.js'
import { execute } from '../../packages/application/src/index.js'
import { project, validator, safeText } from '../../packages/reporting/src/index.js'
import { targetKey } from '../../packages/reporting/src/presentation.js'
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const validate = validator(schema, JSON.parse(readFileSync('schemas/v1/report.schema.json', 'utf8')))

test('report decisions and plan origins remain scoped under 1000 seeded substitutions', async () => {
  const root = fixture({ 'package.json': { workspaces: ['*'] }, 'a/package.json': {}, 'b/package.json': {} })
  const outcome = await execute({ root, command: 'plan', filters: {} }, { schema })
  const report = validate(structuredClone(project(outcome, '0.1.0')))
  if (report.command !== 'plan') throw Error()
  const data = report.result.document.data
  const entries = report.result.executions.filter((e) => e.evidence.length)
  expect(entries.length).toBeGreaterThan(1)
  const actions = data.plan.recommendations
  expect(actions.length).toBeGreaterThan(1)
  for (const seed of [0x070301, 0x070302]) {
    let state = seed
    for (let i = 0; i < 500; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      const entry = entries[state % entries.length]
      const action = actions[state % actions.length]
      if (!entry || !action) throw Error()
      if (seed === 0x070301) {
        const other = entries.find((e) => targetKey(e) !== targetKey(entry))?.evidence[0]
        if (!other) throw Error()
        const executions = report.result.executions.map((e) =>
          e === entry ? { ...e, assessment: { ...e.assessment, evidenceIds: [other.id] } } : e
        )
        expect(
          () => validate({ ...report, result: { ...report.result, executions } }),
          'evidence case ' + i
        ).toThrow()
      } else {
        const other = actions.find((a) => JSON.stringify(a.scope) !== JSON.stringify(action.scope))
        if (!other) throw Error()
        const recommendations = actions.map((a) => (a === action ? { ...a, scope: other.scope } : a))
        const document = {
          ...report.result.document,
          data: { ...data, plan: { ...data.plan, recommendations } }
        }
        expect(
          () => validate({ ...report, result: { ...report.result, document } }),
          'plan case ' + i
        ).toThrow()
      }
    }
  }
  expect(validate(report)).toBe(report)
  expect(Object.isFrozen(outcome)).toBe(true)
  expect(report.operationStatus).toBe('partial')
  expect(() => validate({ ...report, operationStatus: 'completed' })).toThrow()
}, 30000)
test('reject embedded sensitive paths, preserve relative metadata', () => {
  for (const value of ['read /home/person/token', 'in C:\\Users\\name', 'file="/tmp/file"'])
    expect(() => safeText(value)).toThrow()
  expect(safeText('project:apps/example')).toBe('project:apps/example')
})
test('preflight rejects accessors without calling them and cumulative escaping before serialization', () => {
  let touched = false
  const getter = Object.defineProperty({}, 'key', {
    enumerable: true,
    get(): number {
      touched = true
      return 1
    }
  })
  expect(() => validate(getter)).toThrow('invalid-report')
  expect(touched).toBe(false)
  const quotes = '"'.repeat(1048576)
  expect(() => validate(Array(128).fill(quotes))).toThrow('report-limit')
}, 15000)

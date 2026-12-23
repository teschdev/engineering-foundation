// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { execute } from '../../packages/application/src/index.js'
import { project, render, validator, bounded } from '../../packages/reporting/src/index.js'
import { fixture } from '../m4/fixture.js'
const schema: object = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const validate = validator(schema, JSON.parse(readFileSync('schemas/v1/report.schema.json', 'utf8')))
test.each(['detect', 'audit', 'plan'] as const)('round trip %s with stable clock', async (command) => {
  const root = fixture({
    'package.json': { name: 'foo', scripts: { test: 'https://admin:secret@example.com' } },
    'tsconfig.json': { compilerOptions: { strict: false } }
  })
  const request = { command, root, filters: {} }
  const context = { schema, clock: (): Date => new Date(0) }
  const outcome = await execute(request, context)
  const before = structuredClone(outcome)
  const json = render(outcome, 'json', '0.1.0', validate)
  expect(json).toBe(render(await execute(request, context), 'json', '0.1.0', validate))
  expect(json).not.toContain(root)
  expect(json).not.toContain('secret')
  expect(validate(JSON.parse(json))).toEqual(project(outcome, '0.1.0'))
  expect(render(outcome, 'human', '0.1.0', validate)).not.toContain('secret')
  expect(outcome).toEqual(before)
})
test('reject orphan, forged summary, terminal control, wrong version and missing fields', async () => {
  const root = fixture({ 'package.json': {}, 'tsconfig.json': { compilerOptions: { strict: false } } })
  const report = project(
    await execute({ command: 'audit', root, filters: { layer: 2 } }, { schema }),
    '0.1.0'
  )
  const r = validate(report)
  if (r.command !== 'audit') throw Error()
  expect(() => validate({ ...r, schemaVersion: '2' })).toThrow()
  expect(() => validate({ ...r, selection: undefined })).toThrow()
  expect(() => validate({ ...r, limitations: ['\x1b[0m'] })).toThrow()
  expect(() => validate({ ...r, selection: { execution: 'full', presentation: 'full' } })).toThrow()
  r.result.summary.decisions.presented++
  expect(() => validate(r)).toThrow()
  r.result.summary.decisions.presented--
  const item = r.result.executions.find((e) => e.evidence.length)
  if (!item) throw Error()
  item.evidence.pop()
  expect(() => validate(r)).toThrow()
})
test('final budget includes newline, expansion and UTF8', () => {
  expect(bounded('é', 3)).toBe('é')
  expect(() => bounded('é', 2)).toThrow('report-limit')
  expect(() => validate({ value: 'a'.repeat(1048577) })).toThrow()
})

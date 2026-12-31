// SPDX-License-Identifier: MPL-2.0
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import { planDocument } from '../packages/apply-cli/src/json.js'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { insertedBytes, proposeBooleanInsert } from '../packages/core/src/boolean-insert.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const propose = (
  text: string,
  replace = true,
  key: 'compilerOptions.strict' | 'angularCompilerOptions.strictTemplates' = 'compilerOptions.strict'
): ReturnType<typeof proposeBooleanInsert> =>
  proposeBooleanInsert({ path: 'tsconfig.json', key, bytes: bytes(text), shared: false, replace })

const written = '{\n  // chosen long ago\n  "compilerOptions": { "strict": false, "target": "es2022" }\n}\n'

test('only the word changes', async () => {
  const proposal = await propose(written)
  expect(proposal.effect?.kind).toBe('replace-boolean')
  expect(proposal.preview).toMatchObject({ line: 3, before: false, addedLine: '"strict": true' })
  const after = await insertedBytes(proposal.effect!, bytes(written))
  expect(new TextDecoder().decode(after)).toBe(written.replace('"strict": false', '"strict": true'))
})

test('a written false is kept unless the caller says the release allows it', async () => {
  const proposal = await propose(written, false)
  expect(proposal).toMatchObject({ state: 'contrary', effect: null })
})

test('the same key elsewhere in the file is not touched', async () => {
  const text =
    '{"other": {"strict": false}, "compilerOptions": {"nested": {"strict": false}, "strict": false}}'
  const proposal = await propose(text)
  const after = await insertedBytes(proposal.effect!, bytes(text))
  expect(new TextDecoder().decode(after)).toBe(
    '{"other": {"strict": false}, "compilerOptions": {"nested": {"strict": false}, "strict": true}}'
  )
})

test.each([
  ['a member is off too', '{"compilerOptions":{"strict":false,"noImplicitAny":false}}', 'contrary'],
  ['the value is not false', '{"compilerOptions":{"strict":"false"}}', 'contrary'],
  ['the file inherits', '{"extends":"./base.json","compilerOptions":{"strict":false}}', 'unknown']
])('%s: nothing is proposed', async (_name, text, state) => {
  const proposal = await propose(text)
  expect(proposal).toMatchObject({ state, effect: null })
})

test('left out, it is already on', async () => {
  for (const text of ['{}', '{"compilerOptions":{"target":"es2022"}}'])
    expect(await propose(text)).toMatchObject({ state: 'satisfied', effect: null })
})

test('a shared file is left to a person', async () => {
  const proposal = await proposeBooleanInsert({
    path: 'tsconfig.json',
    key: 'compilerOptions.strict',
    bytes: bytes(written),
    shared: true,
    replace: true
  })
  expect(proposal).toMatchObject({ blocker: 'shared-file', effect: null })
})

test('an effect of one kind cannot stand for the other', async () => {
  const proposal = await propose(written)
  const forged = { ...proposal.effect!, kind: 'insert-boolean' as const }
  await expect(insertedBytes(forged, bytes(written))).rejects.toThrow('effect-does-not-match-file')
})

test('an emoji in a comment does not move the change', async () => {
  const text = '{\n  // \u{1F600} why\n  "compilerOptions": { "strict": false }\n}\n'
  const proposal = await propose(text)
  const after = await insertedBytes(proposal.effect!, bytes(text))
  expect(new TextDecoder().decode(after)).toBe(text.replace('false', 'true'))
})

test('the JSON output says which line is replaced, under a newer schema version', async () => {
  const root = mkdtempSync(join(tmpdir(), 'eft-json-'))
  try {
    writeFileSync(join(root, 'package.json'), '{"name":"s","devDependencies":{"typescript":"6.0.3"}}')
    writeFileSync(
      join(root, 'package-lock.json'),
      '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"6.0.3"}}}'
    )
    writeFileSync(join(root, 'tsconfig.json'), written)
    const read = (file: string): object => JSON.parse(readFileSync(file, 'utf8')) as object
    const planner = createChangePlanner(read('schemas/v1/domain.schema.json'))
    const { plan } = await planner.plan({ root, eftVersion: '1.0.0' })
    const document = JSON.parse(planDocument(plan, '1.0.0')) as Record<string, unknown>
    expect(document).toMatchObject({
      schemaVersion: '1.1.0',
      changes: [{ replacedLine: '"strict": false', addedLine: '"strict": true' }]
    })
    const validate = new Ajv2020({ strict: true, allowUnionTypes: true }).compile(
      read('schemas/v1/setup.schema.json')
    )
    expect(validate(document)).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

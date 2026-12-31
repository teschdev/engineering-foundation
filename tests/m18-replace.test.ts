// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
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

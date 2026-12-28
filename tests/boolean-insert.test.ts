// SPDX-License-Identifier: MPL-2.0
import { describe, expect, test } from 'vitest'
import { composeChanges, insertedBytes, proposeBooleanInsert } from '../packages/core/src/index.js'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const propose = (
  text: string,
  key: 'compilerOptions.strict' | 'angularCompilerOptions.strictTemplates' = 'compilerOptions.strict',
  shared = false
): ReturnType<typeof proposeBooleanInsert> =>
  proposeBooleanInsert({ path: 'tsconfig.json', key, bytes: encode(text), shared })
const config = '{\n  "compilerOptions": {\n    "target": "es2022",\n    "secret": "token-123"\n  }\n}\n'

describe('boolean insert', () => {
  test('adds one line and changes no other byte', async () => {
    const result = await propose(config)
    expect(result.preview).toMatchObject({ line: 3, addedLine: '    "strict": true,' })
    const lines = config.split('\n')
    lines.splice(2, 0, result.preview!.addedLine)
    const bytes = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(encode(lines.join('\n'))))
    expect(result.effect?.afterDigest).toBe('sha256:' + Buffer.from(bytes).toString('hex'))
    expect(JSON.stringify(result)).not.toContain('token-123')
  })
  test('keeps tabs, CRLF and compact colons', async () => {
    const result = await propose('{\r\n\t"compilerOptions":{\r\n\t\t"target":"es2022"\r\n\t}\r\n}')
    expect(result.preview?.addedLine).toBe('\t\t"strict":true,')
  })
  test('proposes templates in the Angular object', async () => {
    const result = await propose(
      '{\n  "angularCompilerOptions": {\n    "a": 1\n  }\n}',
      'angularCompilerOptions.strictTemplates'
    )
    expect(result.effect?.key).toBe('angularCompilerOptions.strictTemplates')
  })
  test('ignores look-alike keys inside strings and nested objects', async () => {
    const result = await propose(
      '{\n  "x": { "compilerOptions": {} },\n  "y": "\\"compilerOptions\\": {",\n  "compilerOptions": {\n    "a": 1\n  }\n}'
    )
    expect(result.preview?.line).toBe(5)
  })
  test.each<[string, string, string, string | null]>([
    ['already true', '{"compilerOptions":{"strict":true}}', 'satisfied', null],
    ['explicit false', '{"compilerOptions":{"strict":false}}', 'contrary', 'contrary-value'],
    ['not a boolean', '{"compilerOptions":{"strict":"yes"}}', 'contrary', 'contrary-value'],
    ['a member turned off', '{"compilerOptions":{"strictNullChecks":false}}', 'contrary', 'contrary-value'],
    ['inherited settings', '{"extends":"x","compilerOptions":{}}', 'unknown', 'inherited-configuration'],
    ['solution file', '{"files":[],"compilerOptions":{}}', 'unknown', 'solution-configuration'],
    ['duplicate key', '{"compilerOptions":{},"compilerOptions":{}}', 'unknown', 'duplicate-key'],
    ['an unfinished comment', '{\n "compilerOptions":{}} /* x', 'unreadable', 'not-json'],
    ['a line separator in a comment', '{\n //\u2028"a":1\n "compilerOptions":{}}', 'unreadable', 'not-json'],
    [
      'only a comment in the object',
      '{\n "compilerOptions": {\n // x\n }\n}',
      'absent',
      'unsupported-layout'
    ],
    [
      'a comment before the first member',
      '{\n "compilerOptions": {\n /* x */ "a": 1\n }\n}',
      'absent',
      'unsupported-layout'
    ],
    ['byte order mark', '\uFEFF{}', 'unreadable', 'byte-order-mark'],
    ['deep nesting', '['.repeat(80) + ']'.repeat(80), 'unknown', 'missing-parent-object'],
    ['deep member', '{"a":' + '['.repeat(80) + ']'.repeat(80) + '}', 'unreadable', 'too-deep'],
    ['no parent object', '{}', 'absent', 'missing-parent-object'],
    ['empty parent', '{"compilerOptions":{}}', 'absent', 'unsupported-layout'],
    ['single line', '{"compilerOptions":{"a":1}}', 'absent', 'unsupported-layout'],
    ['mixed newlines', '{\r\n"compilerOptions": {\n  "a": 1\n}}', 'absent', 'unsupported-layout']
  ])('%s proposes nothing', async (_name, text, state, blocker) => {
    expect(await propose(text)).toMatchObject({ state, blocker, effect: null, preview: null })
  })
  test('strict templates conflict with the full template check turned off', async () => {
    expect(
      await propose(
        '{\n  "angularCompilerOptions": {\n    "fullTemplateTypeCheck": false\n  }\n}',
        'angularCompilerOptions.strictTemplates'
      )
    ).toMatchObject({ state: 'contrary', blocker: 'contrary-value', effect: null })
  })
  test('a local group flag over a base is satisfied only with every member on', async () => {
    expect(await propose('{"extends":"x","compilerOptions":{"strict":true}}')).toMatchObject({
      state: 'unknown',
      blocker: 'inherited-configuration'
    })
    const all = [
      'strict',
      'alwaysStrict',
      'noImplicitAny',
      'noImplicitThis',
      'strictBindCallApply',
      'strictBuiltinIteratorReturn',
      'strictFunctionTypes',
      'strictNullChecks',
      'strictPropertyInitialization',
      'useUnknownInCatchVariables'
    ]
    const compilerOptions = Object.fromEntries(all.map((name) => [name, true]))
    expect(await propose(JSON.stringify({ extends: 'x', compilerOptions }))).toMatchObject({
      state: 'satisfied'
    })
  })
  test('an empty include is a solution file like a missing one', async () => {
    expect(await propose('{"files":[],"include":[],"compilerOptions":{}}')).toMatchObject({
      blocker: 'solution-configuration'
    })
  })
  test('proposes nothing for a shared file, invalid UTF-8 or an oversized file', async () => {
    expect(await propose(config, 'compilerOptions.strict', true)).toMatchObject({ blocker: 'shared-file' })
    const base = { path: 'tsconfig.json', key: 'compilerOptions.strict' as const, shared: false }
    expect(await proposeBooleanInsert({ ...base, bytes: new Uint8Array([255]) })).toMatchObject({
      blocker: 'not-utf8'
    })
    expect(await proposeBooleanInsert({ ...base, bytes: new Uint8Array(262145) })).toMatchObject({
      blocker: 'too-large'
    })
  })
  test('rejects an unsafe path', async () => {
    await expect(
      proposeBooleanInsert({
        path: '.git/x.json',
        key: 'compilerOptions.strict',
        bytes: encode(config),
        shared: false
      })
    ).rejects.toThrow('invalid-effect')
  })
  test('feeds the change composer', async () => {
    const { state, editable, effect } = await propose(config)
    const plan = await composeChanges([
      {
        target: { scope: { kind: 'workspace' } as never, capabilityId: 'quality.type-safety' },
        observed: { applicability: 'applicable', state, editable, providers: 1, qualified: false },
        effect: effect!
      }
    ])
    expect(plan.operations.map((o) => o.effect)).toEqual([effect])
  })
})

describe('comments', () => {
  const inserted = async (text: string): Promise<string | null> => {
    const proposal = await propose(text)
    if (!proposal.effect) return null
    const bytes = await insertedBytes(proposal.effect, encode(text))
    return new TextDecoder().decode(bytes)
  }
  const line = '    "strict": true,'
  test.each([
    ['above the file', '/* a: https://x */\n{\n  "compilerOptions": {|\n    "a": "//b /* c"\n  }\n}\n'],
    ['after the brace', '{\n  "compilerOptions": { // why|\n    "a": 1\n  }\n}'],
    ['over several lines after the brace', '{\n  "compilerOptions": { /* why\n  */|\n    "a": 1\n  }\n}'],
    ['above the first member', '{\n  "compilerOptions": {|\n    // about a\n    "a": 1\n  }\n}'],
    [
      'naming the setting',
      '{\n  // "strict": false\n  "compilerOptions": {|\n    "a": 1 /* "strict": false */\n  }\n}'
    ]
  ])('adds one line and keeps every other byte: %s', async (_, marked) => {
    const [before, after] = marked.split('|') as [string, string]
    expect(await inserted(before + after)).toBe(before + '\n' + line + after)
  })
  test('stays fast with many comments and many line breaks inside one', async () => {
    const text = '/**/'.repeat(30000) + '{"compilerOptions":{ /*' + '\n'.repeat(130000) + '*/\n  "a":1}}'
    const started = performance.now()
    expect((await propose(text)).effect).not.toBeNull()
    expect(performance.now() - started).toBeLessThan(3000)
  })
  test('does not take "/*/" for a comment', async () => {
    expect(await propose('{\n  "compilerOptions": {\n    "a": 1\n  }\n}\n/*/')).toMatchObject({
      blocker: 'not-json'
    })
  })
  test('counts a lone carriage return as a line in the preview', async () => {
    const { preview } = await propose('// a\r{\n  "compilerOptions": {\n    "a": 1\n  }\n}\n')
    expect(preview?.line).toBe(4)
  })
  test('keeps Windows line endings', async () => {
    const text = '// x\r\n{\r\n  "compilerOptions": {\r\n    "a": 1\r\n  }\r\n}\r\n'
    expect(await inserted(text)).toBe(text.replace('{\r\n    "a"', '{\r\n' + line + '\r\n    "a"'))
  })
  test('reads a setting that is written beside comments', async () => {
    expect(await propose('{\n  "compilerOptions": {\n    "strict": /* no */ false\n  }\n}')).toMatchObject({
      state: 'contrary'
    })
  })
})

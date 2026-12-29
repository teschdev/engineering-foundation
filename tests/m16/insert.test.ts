// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'
import { describe, expect, test } from 'vitest'
import { insertedBytes, proposeBooleanInsert } from '../../packages/core/src/index.js'
import { cases } from './cases.js'

type Pick = (size: number) => number
const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const decode = (bytes: Uint8Array): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
const one = <T>(pick: Pick, values: readonly T[]): T => values[pick(values.length)]!

const keys = ['target', 'module', 'a/*b', '//c', 'd"e', 'f\\g', 'h{', '}i', 'ção', 'strictish']
const comments = ['', '// line', '/* block */', '/* two\nlines */', '// "strict": false', '/*/ odd */']

function value(pick: Pick, depth: number): unknown {
  const kind = pick(depth > 2 ? 4 : 6)
  if (kind === 0) return pick(1000)
  if (kind === 1) return one(pick, keys)
  if (kind === 2) return one(pick, [null, false, true])
  if (kind === 3) return '*/ {,' + one(pick, keys)
  if (kind === 4) return Array.from({ length: pick(3) }, () => value(pick, depth + 1))
  return Object.fromEntries(Array.from({ length: pick(3) }, () => [one(pick, keys), value(pick, depth + 1)]))
}

/** A configuration with comments around and between members, in a random layout. */
function config(pick: Pick): string {
  const newline = pick(2) ? '\n' : '\r\n'
  const unit = one(pick, ['  ', '    ', '\t'])
  const note = (indent: string): string => {
    const comment = one(pick, comments).replaceAll('\n', newline)
    return comment ? indent + comment + newline : ''
  }
  const members = (entries: [string, unknown][], indent: string): string =>
    entries
      .map(
        ([key, item], i) =>
          note(indent) +
          `${indent}${JSON.stringify(key)}: ${JSON.stringify(item)}${i < entries.length - 1 || pick(4) === 0 ? ',' : ''}${newline}`
      )
      .join('')
  const options = Object.entries(
    Object.fromEntries(Array.from({ length: 1 + pick(4) }, () => [one(pick, keys), value(pick, 0)]))
  )
  const top = Object.entries(
    Object.fromEntries(Array.from({ length: pick(3) }, () => ['x' + pick(5), value(pick, 0)]))
  )
  return (
    note('') +
    `{${newline}` +
    (top.length ? members(top, unit).trimEnd() + ',' + newline : '') +
    `${unit}"compilerOptions": {${newline}` +
    members(options, unit + unit) +
    `${unit}}${newline}}${newline}`
  )
}

/** TypeScript's own reading of a configuration is the judge, not the parser under test. */
function read(text: string): Record<string, unknown> {
  const { config: parsed, error } = ts.parseConfigFileTextToJson('tsconfig.json', text)
  expect(error).toBeUndefined()
  return parsed as Record<string, unknown>
}
const propose = (bytes: Uint8Array): ReturnType<typeof proposeBooleanInsert> =>
  proposeBooleanInsert({ path: 'tsconfig.json', key: 'compilerOptions.strict', shared: false, bytes })

/** What must hold for any input: at most one added line, which turns the option on and nothing else. */
async function check(bytes: Uint8Array): Promise<boolean> {
  const kept = Uint8Array.from(bytes)
  const { effect, preview, editable, state } = await propose(bytes)
  expect(bytes).toEqual(kept)
  if (!effect) {
    expect(preview).toBeNull()
    expect(editable && state !== 'satisfied').toBe(false)
    return false
  }
  const before = decode(bytes)
  const after = decode(await insertedBytes(effect, bytes))
  const added = after.length - before.length
  const at = [...before].findIndex((_, i) => before[i] !== after[i])
  expect(after.slice(0, at) + after.slice(at + added)).toBe(before)
  expect(after.slice(at, at + added).split('\n')).toHaveLength(2)
  const parsed = read(before)
  const options = parsed['compilerOptions'] as object
  expect(read(after)).toEqual({ ...parsed, compilerOptions: { ...options, strict: true } })
  return true
}

describe('generated configurations', () => {
  test('seed 160101: comments, strings and layouts keep every other byte', async () => {
    let proposed = 0
    await cases(0x160101, 1500, async (pick) => {
      if (await check(encode(config(pick)))) proposed++
    })
    // Without this, refusing everything would pass.
    expect(proposed).toBeGreaterThan(1000)
  }, 60000)

  test('seed 160102: damaged bytes never break the rule', async () => {
    const pieces = [
      '{',
      '}',
      '"',
      ',',
      ':',
      '/*',
      '*/',
      '//',
      '\\',
      '\n',
      '\r',
      '\u2028',
      '\uFEFF',
      '[',
      'null'
    ]
    await cases(0x160102, 4000, async (pick) => {
      let text = config(pick)
      for (let change = 1 + pick(3); change > 0; change--) {
        const at = pick(text.length + 1)
        const drop = pick(3)
        text = text.slice(0, at) + (pick(3) ? one(pick, pieces) : '') + text.slice(at + drop)
      }
      const bytes = encode(text)
      if (!pick(10) && bytes.length) bytes[pick(bytes.length)] = 128 + pick(128)
      await check(bytes)
    })
  }, 60000)

  test('a comma before a closing bracket changes nothing but what TypeScript already accepts', async () => {
    const text = '{\n  "compilerOptions": {\n    "lib": ["es2022",],\n    "a": ",}", // ,\n  },\n}\n'
    const { effect } = await propose(encode(text))
    const result = decode(await insertedBytes(effect!, encode(text)))
    expect(result).toBe(text.replace('{\n    "lib"', '{\n    "strict": true,\n    "lib"'))
    expect(read(result).compilerOptions).toEqual({ strict: true, lib: ['es2022'], a: ',}' })
  })
  test.each(['[,]', '[1,,]', '{,}', '{"a":,}', '{"a":1,,}', '1,'])(
    'a comma after no value stays an error: %s',
    async (value) => {
      const text = `{\n  "compilerOptions": {\n    "x": 1\n  },\n  "y": ${value === '1,' ? '1 1' : value}\n}\n`
      expect((await propose(encode(text))).blocker).toBe('not-json')
    }
  )

  test('an effect is applied only to the file it was derived from', async () => {
    const bytes = encode('{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n')
    const { effect } = await propose(bytes)
    const other = 'sha256:' + '0'.repeat(64)
    for (const changed of [{ beforeDigest: other }, { afterDigest: other }])
      await expect(insertedBytes({ ...effect!, ...changed }, bytes)).rejects.toThrow(
        'effect-does-not-match-file'
      )
  })

  test('the result stays within the size a file may have to be read again', async () => {
    const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
    const added = '\n    "strict": true,'.length
    const sized = (bytes: number): Uint8Array => encode(config + ' '.repeat(bytes - config.length))
    expect((await propose(sized(262144 - added))).effect).not.toBeNull()
    expect(await propose(sized(262144 - added + 1))).toMatchObject({ editable: false, blocker: 'too-large' })
  })
})

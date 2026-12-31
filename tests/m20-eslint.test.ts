// SPDX-License-Identifier: MPL-2.0
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { flatConfig } from '../packages/adapter-typescript/src/index.js'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { documentTemplates } from '../packages/core/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

/** M20, part 3: one rule, in its own file, loaded by one line, only where the layout is recognized. */
const domain = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const made: string[] = []
afterEach(() => {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
})
const config = "import js from '@eslint/js'\n\nexport default [\n  js.configs.recommended\n]\n"
function project(files: Record<string, string> = {}, plugin = true): string {
  const root = mkdtempSync(join(tmpdir(), 'eft-lint-'))
  made.push(root)
  const all: Record<string, string> = {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'package.json': '{"name":"s","devDependencies":{"eslint":"9.39.1"}}',
    'package-lock.json': '{"lockfileVersion":3,"packages":{"node_modules/eslint":{"version":"9.39.1"}}}',
    'node_modules/eslint/package.json': '{"name":"eslint","version":"9.39.1"}',
    ...(plugin
      ? {
          'node_modules/@eslint-community/eslint-plugin-eslint-comments/package.json':
            '{"name":"@eslint-community/eslint-plugin-eslint-comments","version":"4.5.0"}'
        }
      : {}),
    'eslint.config.mjs': config,
    ...files
  }
  for (const [path, content] of Object.entries(all)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}
const plan = async (root: string): Promise<{ kinds: string[]; lint: string[] }> => {
  const { plan } = await createChangePlanner(domain).plan({ root, eftVersion: '1.0.0' })
  return {
    kinds: plan.content.operations.map((o) => `${o.effect.kind} ${o.effect.path}`),
    lint: plan.content.intents
      .filter((i) => i.target.capabilityId === 'quality.lint')
      .map((i) => i.classification)
  }
}

const supported =
  process.platform === 'linux' &&
  ((): boolean => {
    try {
      checkFilesystem(tmpdir())
      return true
    } catch {
      return false
    }
  })()

function session(answer: string | ((question: string, text: string) => string)): {
  io: Terminal
  text: () => string
  questions: string[]
} {
  const lines: string[] = []
  const questions: string[] = []
  const text = (): string => lines.join('\n')
  return {
    text,
    questions,
    io: {
      cwd: tmpdir(),
      version: '1.0.0',
      interactive: true,
      ci: false,
      domain: (): object => domain,
      out: (line): void => void lines.push(line),
      error: (line): void => void lines.push(line),
      ask: (question): Promise<string> => {
        questions.push(question)
        return Promise.resolve(typeof answer === 'string' ? answer : answer(question, text()))
      }
    }
  }
}

describe('recognizing a flat configuration', () => {
  const at = (text: string): string | null => {
    const found = flatConfig(text, 'esm')
    return found && text.slice(found.spreadAt)
  }
  test('finds the list an ES module exports', () => {
    expect(at('export default [a]\n')).toBe('a]\n')
    expect(at("import { defineConfig } from 'eslint/config'\nexport default defineConfig([a])\n")).toBe('a])\n')
    expect(at("import { defineConfig } from 'eslint/config'\nexport default defineConfig(a)\n")).toBe('a)\n')
    expect(at("import ts from 'typescript-eslint'\nexport default ts.config(\n  a\n)\n")).toBe('\n  a\n)\n')
  })
  test('leaves anything else to a person', () => {
    for (const text of [
      'module.exports = [a]\n',
      'const c = [a]\nexport default c\n',
      'export default defineConfig(a)\n',
      "import { defineConfig } from 'other'\nexport default defineConfig(a)\n",
      'export default [a\n',
      '// export default [a]\n',
      'const eft = 1\nexport default [eft]\n',
      'export default { rules: {} }\n'
    ])
      expect(flatConfig(text, 'esm'), text).toBeNull()
  })
})

const angular = [
  '// @ts-check',
  "const eslint = require('@eslint/js')",
  "const { defineConfig } = require('eslint/config')",
  '',
  'module.exports = defineConfig([',
  '  eslint.configs.recommended',
  '])',
  ''
].join('\n')

describe('a CommonJS configuration, as Angular generates', () => {
  test('gets the rules as CommonJS, after the comment and inside the list', async () => {
    const root = project({ 'eslint.config.js': angular })
    expect((await plan(root)).kinds).toEqual([
      'create-document eslint.eft.cjs',
      'load-config eslint.config.js'
    ])
    const found = flatConfig(angular, 'commonjs')!
    expect([angular.slice(found.importAt, found.importAt + 5), angular.slice(found.spreadAt)]).toEqual([
      'const',
      '\n  eslint.configs.recommended\n])\n'
    ])
  })
  test('is found at the root of a workspace, where no project is', async () => {
    const root = project({
      'eslint.config.js': angular,
      'angular.json': '{"version":1,"projects":{"a":{"root":"projects/a"}}}',
      'projects/a/src/main.ts': 'export {}\n'
    })
    expect((await plan(root)).kinds).toEqual([
      'create-document eslint.eft.cjs',
      'load-config eslint.config.js'
    ])
  })
  test('is left alone when it mixes the two styles or exports another way', () => {
    for (const text of [
      "import a from 'a'\nmodule.exports = [a]\n",
      'exports.default = []\n',
      'module.exports = [a]\nmodule.exports = [b]\n',
      "const { defineConfig } = require('other')\nmodule.exports = defineConfig([])\n"
    ])
      expect(flatConfig(text, 'commonjs'), text).toBeNull()
  })
})

describe('the plan', () => {
  test('creates the rules first and loads them after', async () => {
    expect(await plan(project())).toEqual({
      kinds: ['create-document eslint.eft.mjs', 'load-config eslint.config.mjs'],
      lint: ['assisted', 'assisted']
    })
  })
  test('leaves it to a person without the plugin, or with a layout it does not know', async () => {
    // Without the plugin it is offered with its package, last the line that needs both.
    expect((await plan(project({}, false))).kinds).toEqual([
      'add-dependency package.json',
      'create-document eslint.eft.mjs',
      'load-config eslint.config.mjs'
    ])
    // Declared and not installed, or with nothing locked, installing stays with a person.
    const plugin = '@eslint-community/eslint-plugin-eslint-comments'
    const declared = `{"name":"s","devDependencies":{"eslint":"9.39.1","${plugin}":"4.8.1"}}`
    expect(await plan(project({ 'package.json': declared }, false))).toEqual({ kinds: [], lint: ['manual'] })
    const unlocked = project({}, false)
    rmSync(join(unlocked, 'package-lock.json'))
    expect(await plan(unlocked)).toEqual({ kinds: [], lint: ['manual'] })
    const unknown = project({ 'eslint.config.mjs': 'const c = []\nexport default c\n' })
    expect((await plan(unknown)).kinds).toEqual([])
  })
  test('proposes nothing over a file of its name, or where the project uses the plugin', async () => {
    for (const files of [
      { 'eslint.eft.mjs': 'export default []\n' },
      { 'eslint.config.mjs': "import c from '@eslint-community/eslint-plugin-eslint-comments'\n" + config }
    ])
      expect((await plan(project(files))).kinds).toEqual([])
  })
})

describe.skipIf(!supported)('the command', () => {
  test('creates the file, adds the lines and takes both back, in that order', async () => {
    const root = project()
    const record = join(mkdtempSync(join(tmpdir(), 'eft-record-')), 'record')
    made.push(join(record, '..'))
    const apply = session('apply 2')
    expect(await run(['apply', root, '--record', record], apply.io), apply.text()).toBe(0)
    expect(apply.text()).toContain('new file eslint.eft.mjs')
    expect(apply.text()).toContain("+ import eft from './eslint.eft.mjs'")
    expect(readFileSync(join(root, 'eslint.config.mjs'), 'utf8')).toBe(
      "import eft from './eslint.eft.mjs'\nimport js from '@eslint/js'\n\nexport default [\n  ...eft,\n  js.configs.recommended\n]\n"
    )
    expect(readFileSync(join(root, 'eslint.eft.mjs'), 'utf8')).toBe(documentTemplates['eslint-disable-reason'])
    // Applied once, there is nothing left to propose.
    expect((await plan(root)).kinds).toEqual([])
    // The created file is not offered while the line that loads it is there.
    const first = session('restore 1')
    expect(await run(['restore', root, '--record', record], first.io), first.text()).toBe(0)
    expect(readFileSync(join(root, 'eslint.config.mjs'), 'utf8')).toBe(config)
    const second = session('restore 1')
    expect(await run(['restore', root, '--record', record], second.io), second.text()).toBe(0)
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(false)
  })

  test('keeps the rules while the configuration loads them, however it was changed since', async () => {
    const root = project()
    const record = join(mkdtempSync(join(tmpdir(), 'eft-record-')), 'record')
    made.push(join(record, '..'))
    expect(await run(['apply', root, '--record', record], session('apply 2').io)).toBe(0)
    const file = join(root, 'eslint.config.mjs')
    writeFileSync(file, readFileSync(file, 'utf8') + '// mine\n')
    const s = session('restore 1')
    await run(['restore', root, '--record', record], s.io)
    expect(s.text()).toContain('still loads it')
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(true)
    // With the line gone by hand, the file is offered.
    writeFileSync(file, config)
    const after = session('restore 1')
    await run(['restore', root, '--record', record], after.io)
    expect(existsSync(join(root, 'eslint.eft.mjs')), after.text()).toBe(false)
  })

  test('asks for each of two unrelated changes and writes only what was accepted', async () => {
    const root = project({
      'package.json': '{"name":"s","devDependencies":{"eslint":"9.39.1","typescript":"5.9.3"}}',
      'package-lock.json':
        '{"lockfileVersion":3,"packages":{"node_modules/eslint":{"version":"9.39.1"},"node_modules/typescript":{"version":"5.9.3"}}}',
      'tsconfig.json': '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
    })
    const record = join(mkdtempSync(join(tmpdir(), 'eft-record-')), 'record')
    made.push(join(record, '..'))
    const chosen = session((question, text): string =>
      question.includes('include') ? (text.split('of 2:').at(-1)!.includes('strict') ? 'yes' : 'no') : 'apply 1'
    )
    expect(await run(['apply', root, '--record', record], chosen.io), chosen.text()).toBe(0)
    expect(chosen.questions).toHaveLength(3)
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toContain('"strict": true')
    expect(readFileSync(join(root, 'eslint.config.mjs'), 'utf8')).toBe(config)
    expect(existsSync(join(root, 'eslint.eft.mjs'))).toBe(false)
  })

  test('says in JSON what it would create and add, under a newer version', async () => {
    const s = session('')
    expect(await run(['plan', project(), '--format', 'json'], s.io)).toBe(0)
    const document = JSON.parse(s.text()) as { schemaVersion: string; files: { action: string }[] }
    expect(document.schemaVersion).toBe('1.2.0')
    expect(document.files.map((f) => f.action)).toEqual(['create', 'add-lines'])
    const schema = JSON.parse(readFileSync('schemas/v1/setup.schema.json', 'utf8')) as object
    expect(new Ajv2020({ strict: false }).validate(schema, document)).toBe(true)
  })
})

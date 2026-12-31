// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'

/** M20, part 4: a configuration two applications use is changed only when both are known. */
const domain = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object
const made: string[] = []
afterEach(() => {
  for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
})

const app = (name: string): object => ({
  projectType: 'application',
  root: `projects/${name}`,
  architect: {
    build: {
      builder: '@angular/build:application',
      options: { tsConfig: `projects/${name}/tsconfig.app.json` }
    }
  }
})
const base = `{
  "compilerOptions": {
    "target": "ES2022"
  },
  "angularCompilerOptions": {
    "enableI18nLegacyMessageIdFormat": false
  },
  "files": [],
  "references": [{ "path": "./projects/a/tsconfig.app.json" }, { "path": "./projects/b/tsconfig.app.json" }]
}
`
function workspace(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'eft-two-'))
  made.push(root)
  const versions = { typescript: '5.9.3', '@angular/core': '21.0.0', '@angular/compiler-cli': '21.0.0' }
  const all: Record<string, string> = {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'package.json': JSON.stringify({ name: 'w', dependencies: versions }),
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: Object.fromEntries(Object.entries(versions).map(([n, v]) => [`node_modules/${n}`, { version: v }]))
    }),
    'angular.json': JSON.stringify({ version: 1, projects: { a: app('a'), b: app('b') } }),
    'tsconfig.json': base
  }
  for (const [name, version] of Object.entries(versions))
    all[`node_modules/${name}/package.json`] = JSON.stringify({ name, version })
  for (const name of ['a', 'b']) {
    all[`projects/${name}/tsconfig.app.json`] = '{ "extends": "../../tsconfig.json", "include": ["src/**/*.ts"] }'
    all[`projects/${name}/src/main.ts`] = 'export const x = 1\n'
  }
  for (const [path, content] of Object.entries({ ...all, ...files })) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}
const changes = async (root: string): Promise<[string, unknown][]> => {
  const { plan } = await createChangePlanner(domain).plan({ root, eftVersion: '1.0.0' })
  return plan.content.operations.map((o) => [o.effect.path, 'usedBy' in o.preview ? o.preview.usedBy : null])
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

describe('a configuration two applications use', () => {
  test('is proposed once, naming both', async () => {
    expect(await changes(workspace())).toEqual([['tsconfig.json', ['projects/a', 'projects/b']]])
  })
  test('stays with a person when one of them has it off, or cannot be read', async () => {
    for (const files of [
      { 'projects/b/tsconfig.app.json': '{ "extends": "../../tsconfig.json", "compilerOptions": { "strict": false }, "angularCompilerOptions": { "strictTemplates": false } }' },
      { 'projects/b/tsconfig.app.json': '{ "extends": "../../missing.json" }' }
    ])
      expect(await changes(workspace(files))).toEqual([])
  })
  test('stays with a person when a user of the file may not have been seen', async () => {
    const child = '{ "extends": "../../tsconfig.json" }'
    for (const files of [
      { 'tools/build/tsconfig.json': child },
      { 'libs/coverage/tsconfig.json': child },
      { 'libs/my lib/tsconfig.json': child },
      { 'libs/c/package.json': '{"name":"c"}', 'libs/c/tsconfig.json': '{ "extends": "w/tsconfig.json" }' }
    ])
      expect(await changes(workspace(files)), Object.keys(files)[0]).toEqual([])
  })
  test('is still proposed beside assets whose names have spaces or accents', async () => {
    const files = { 'projects/a/src/assets/my logo.svg': '<svg/>', 'docs/ícone (1).png': 'x' }
    const found = await changes(workspace(files))
    expect(found.map(([path]) => path)).toEqual(['tsconfig.json'])
  })
  test('names a project that uses the root file and has another configuration below it', async () => {
    const files = {
      'libs/c/package.json': '{"name":"c","devDependencies":{"typescript":"5.9.3"}}',
      'libs/c/x.ts': 'export {}\n',
      'libs/c/cypress/tsconfig.json': '{}'
    }
    expect((await changes(workspace(files)))[0]?.[1]).toContain('libs/c')
  })
  test('is left alone by an application with a configuration that does not inherit it', async () => {
    const files = { 'projects/a/tsconfig.app.json': '{}', 'projects/b/tsconfig.app.json': '{}' }
    expect(await changes(workspace(files))).toEqual([])
  })
})

describe.skipIf(!supported)('the command', () => {
  test('says who uses the file, changes it and verifies it', async () => {
    const root = workspace()
    const record = join(mkdtempSync(join(tmpdir(), 'eft-record-')), 'record')
    made.push(join(record, '..'))
    const s = session('apply 1')
    expect(await run(['apply', root, '--record', record], s.io), s.text()).toBe(0)
    expect(s.text()).toContain('Used by: projects/a, projects/b')
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toContain('"strict": true')
    const restore = session('restore 1')
    expect(await run(['restore', root, '--record', record], restore.io), restore.text()).toBe(0)
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toBe(base)
  })
})

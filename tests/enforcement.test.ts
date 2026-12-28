// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { spawnSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'

let cwd: string
function write(path: string, text: string): void {
  writeFileSync(join(cwd, path), text)
}

beforeEach((): void => {
  cwd = mkdtempSync(join(tmpdir(), 'eft-'))
  for (const file of ['package.json', 'eslint.config.mjs', 'tsconfig.json', 'tsconfig.build.json',
    'scripts', 'packages']) {
    cpSync(file, join(cwd, file), {
      recursive: true,
      filter: (path): boolean => !path.endsWith('node_modules')
    })
  }
  const modules = join(cwd, 'packages/core/node_modules/@eft')
  mkdirSync(modules, { recursive: true })
  symlinkSync(join(cwd, 'packages/contracts'), join(modules, 'contracts'), 'junction')
  for (const pkg of ['discovery', 'infrastructure', 'adapter-angular', 'adapter-typescript', 'adapter-repository', 'adapter-javascript', 'assessment', 'application', 'cli', 'reporting', 'apply', 'apply-cli', 'launch']) {
    cpSync(resolve('packages', pkg, 'node_modules'), join(cwd, 'packages', pkg, 'node_modules'), { recursive: true, verbatimSymlinks: true })
  }
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'), 'junction')
})

afterEach((): void => {
  rmSync(cwd, { recursive: true, force: true })
})

function run(...args: string[]): { status: number | null, output: string } {
  const log = join(cwd, 'command.log')
  const fd = openSync(log, 'w')
  try {
    const result = spawnSync(process.execPath, args, { cwd, stdio: ['ignore', fd, fd] })
    if (result.error) throw result.error
    return { status: result.status, output: readFileSync(log, 'utf8') }
  } finally {
    closeSync(fd)
  }
}

const core = 'packages/core/src/index.ts'
const boundary = 'scripts/boundaries.mts'

test('allows local modules and the public contracts entry', (): void => {
  write('packages/core/src/local.ts', 'export {}')
  write(core, "import './local.js'; export type {} from '@eft/contracts'")
  expect(run(boundary)).toEqual({ status: 0, output: '' })
})

test.each([
  ["import '@angular/core'", '@angular/core'],
  ["export * from '@eft/cli'", '@eft/cli'],
  ["type X = import('@eft/commercial').X", '@eft/commercial'],
  ["import('node:fs/promises')", 'node:fs/promises'],
  ["require('fs')", 'fs'],
  ["import fs = require('node:fs')", 'node:fs'],
  ["import '../../contracts/src/index.js'", '../../contracts/src/index.js'],
  ["import '@eft/contracts/internal'", '@eft/contracts/internal'],
  ['import(variable)', '<computed>']
])('rejects %s', (source, name): void => {
  write("packages/core/src/probe.ts", source)
  const result = run(boundary)
  expect(result.output).toContain('forbidden dependency ' + name)
  expect(result.status).toBe(1)
})

test('rejects reverse imports and unused manifest dependencies', (): void => {
  write('packages/contracts/src/index.ts', "import '@eft/core'")
  write('packages/contracts/package.json', '{"optionalDependencies":{"react":"1"}}')
  const result = run(boundary)
  expect(result.output).toContain('forbidden dependency @eft/core')
  expect(result.output).toContain('forbidden dependency react')
  expect(result.status).toBe(1)
})

test('missing input cannot pass', (): void => {
  rmSync(join(cwd, core))
  const result = run(boundary)
  expect(result.status).toBe(1)
  expect(result.output).toContain('ENOENT')
})

test('verify propagates a boundary failure after lint and typecheck', (): void => {
  write("packages/core/src/probe.ts", "import 'node:fs'")
  const pnpm = process.env.npm_execpath
  if (!pnpm) throw new Error('Run via pnpm test')
  const result = run(pnpm, 'verify')
  expect(result.output).toContain('forbidden dependency node:fs')
  expect(result.status).toBe(1)
  expect(result.output).not.toContain('vitest run')
}, 30000)

test('lint rejects explicit any', (): void => {
  write(core, 'export type Unsafe = any')
  const result = run('node_modules/eslint/bin/eslint.js', core)
  expect(result.output).toContain('@typescript-eslint/no-explicit-any')
  expect(result.status).toBe(1)
}, 15000)

test.each(['tsconfig.json', 'tsconfig.build.json'])('%s rejects implicit any', (config): void => {
  write(core, 'export function identity(value): unknown { return value }')
  const result = run('node_modules/typescript/bin/tsc', '-p', config)
  expect(result.output).toContain('TS7006')
  expect(result.status).toBeGreaterThan(0)
}, 30000)

test.each(['node:fs', '@eft/adapter-angular', '@eft/commercial', 'ajv'])(
  'contracts rejects %s', (name): void => {
    write('packages/contracts/src/invalid.ts', `import '${name}'`)
    const result = run(boundary)
    expect(result.status).toBe(1)
    expect(result.output).toContain('forbidden dependency ' + name)
  }
)

test('contracts rejects cycles including type exports', (): void => {
  write('packages/contracts/src/a.ts', "export type * from './b.js'")
  write('packages/contracts/src/b.ts', "export type * from './a.js'")
  const result = run(boundary)
  expect(result.status).toBe(1)
  expect(result.output).toContain('contracts import cycle')
})

test('compiler accepts the public API and rejects private paths and mismatched IDs', (): void => {
  const source = `import type { Workspace, EvidenceId } from '@eft/contracts'
    declare const workspace: Workspace
    export const id: Workspace['id'] = workspace.id`
  const tsc = ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']
  write("packages/core/src/probe.ts", source)
  expect(run(...tsc)).toEqual({ status: 0, output: '' })
  write("packages/core/src/probe.ts", source + `
    export const wrong: EvidenceId = workspace.id
    export type { Project } from '@eft/contracts/src/data.js'`)
  const result = run(...tsc)
  expect(result.status).toBeGreaterThan(0)
  expect(result.output).toContain('TS2322')
  expect(result.output).toContain('TS2307')
}, 30000)

test('contracts:check rejects stale generated types', (): void => {
  cpSync('schemas', join(cwd, 'schemas'), { recursive: true })
  write('packages/contracts/src/domain.generated.ts', 'export {}')
  const result = run('scripts/contracts.mts')
  expect(result.status).toBe(1)
  expect(result.output).toContain('Run corepack pnpm contracts:generate')
}, 15000)

test('core rejects cycles including type exports', (): void => {
  write('packages/core/src/a.ts', "export type * from './b.js'")
  write('packages/core/src/b.ts', "export type * from './a.js'")
  const result = run(boundary)
  expect(result.status).toBe(1)
  expect(result.output).toContain('core import cycle')
})

test.each(['ajv', '@eft/adapter-angular', '@eft/contracts/src/data.js'])(
  'core rejects %s', (name): void => {
    write('packages/core/src/invalid.ts', `import '${name}'`)
    const result = run(boundary)
    expect(result.status).toBe(1)
    expect(result.output).toContain('forbidden dependency ' + name)
  }
)

test('adapters and composition cannot bypass the reader or reverse dependency direction', () => {
  write('packages/adapter-angular/src/bypass.ts', "import 'node:fs'")
  write('packages/adapter-repository/src/cycle.ts', "import '@eft/adapter-angular'")
  write('packages/assessment/src/bypass.ts', "import 'node:child_process'")
  const result = run(boundary)
  expect(result.status).toBe(1)
  for (const name of ['node:fs', '@eft/adapter-angular', 'node:child_process'])
    expect(result.output).toContain('forbidden dependency ' + name)
})

test('presentation cannot run application or import adapters and application cannot read files',()=>{
  write('packages/reporting/src/bypass.ts',"import '@eft/application'; import '@eft/adapter-angular'")
  write('packages/application/src/bypass.ts',"import 'node:fs'")
  const result=run(boundary)
  expect(result.status).toBe(1)
  for(const message of ['application types only','forbidden dependency @eft/adapter-angular','forbidden dependency node:fs'])expect(result.output).toContain(message)
})

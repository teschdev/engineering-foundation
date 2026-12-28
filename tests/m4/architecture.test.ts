// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { evaluate } from './fixture.js'
const circular = 'architecture.circular-dependencies'
const boundary = 'architecture.module-boundaries'
const structure = 'architecture.structural-consistency'
const compatibility = 'angular.compatibility'
test.each(['value', 'type'])('barrel cycle classified as %s', async (kind) => {
  const keyword = kind === 'value' ? '' : 'type'
  const entry = await evaluate(circular, {
    'a.ts': 'import ' + keyword + " {b} from './index'",
    'index.ts': 'export ' + keyword + " {b} from './a'"
  })
  expect(entry.result.evidence.find((e) => e.description === 'cycle')?.payload).toMatchObject({
    kind,
    path: ['a.ts', 'index.ts', 'a.ts']
  })
  expect(entry.findings[0]?.category).toBe('risk')
})
test('bounded acyclic graph and alias resolution', async () => {
  const entry = await evaluate(circular, {
    'tsconfig.json': { compilerOptions: { paths: { '@lib/*': ['./lib/*'] } } },
    'a.ts': "import('@lib/b')",
    'lib/b.ts': 'export {}'
  })
  expect(entry.result.assessment.assurance).toBe('verified')
  expect(entry.findings).toHaveLength(0)
  expect(entry.result.evidence.some((e) => e.payload?.target === 'lib/b.ts')).toBe(true)
})
test.each(["import './unknown'", 'import(variable)', 'const = ;'])('incomplete graph %s', async (code) => {
  const entry = await evaluate(circular, { 'a.ts': code })
  expect(entry.result.assessment.assurance).toBe('unknown')
  expect(entry.result.assessment.status).toBe('partial')
})
test('documented boundaries never create restrictions', async () => {
  const entry = await evaluate(boundary, {
    'architecture.md': 'Avoid private imports',
    'a.ts': "import './private'"
  })
  expect(entry.findings).toHaveLength(0)
  expect(entry.result.assessment.availability).toBe('unknown')
})
test.each(['private', 'public'])('explicit boundaries compare %s imports', async (name) => {
  const entry = await evaluate(boundary, {
    '.eslintrc.json': { rules: { 'no-restricted-imports': ['error', './private'] } },
    'a.ts': "import './" + name + "'",
    [name + '.ts']: 'export {}'
  })
  expect(entry.findings.length).toBe(name === 'private' ? 1 : 0)
  expect(entry.result.assessment.availability).toBe('present')
})
test('repetition is descriptive, exceptions do not imply violations', async () => {
  const entry = await evaluate(structure, { 'a/a.service.ts': '', 'b/b.service.ts': '', 'c/c.module.ts': '' })
  expect(entry.result.evidence.some((e) => e.description === 'repeated-layout')).toBe(true)
  expect(entry.findings).toHaveLength(0)
})
test.each(['app', 'other'])('declared source root %s', async (sourceRoot) => {
  const entry = await evaluate(structure, { 'project.json': { sourceRoot }, 'app/src.ts': '' })
  expect(entry.result.evidence.some((e) => e.payload?.observed === (sourceRoot === 'app'))).toBe(true)
  expect(entry.findings.length).toBe(sourceRoot === 'app' ? 0 : 1)
})
test.each([
  ['17.0.0', '5.2.0', '5.3.0'],
  ['17.2.0', '5.3.0', '5.4.0'],
  ['17.3.0', '5.4.0', '5.5.0'],
  ['18.0.0', '5.4.0', '5.5.0'],
  ['18.2.0', '5.5.0', '5.6.0'],
  ['19.0.0', '5.5.0', '5.7.0'],
  ['19.1.0', '5.7.0', '5.8.0'],
  ['19.2.0', '5.8.0', '5.9.0'],
  ['20.0.0', '5.8.0', '5.9.0'],
  ['20.3.0', '5.9.0', '6.0.0'],
  ['21.0.0', '5.9.0', '6.0.0']
])('Angular matrix %s', async (core, compatible, incompatible) => {
  for (const typescript of [compatible, incompatible]) {
    const entry = await evaluate(compatibility, {
      'package.json': { dependencies: { '@angular/core': core, typescript, rxjs: '7.8.0' } },
      '.node-version': '20.19.0'
    })
    const pairs = entry.result.evidence.filter((e) => e.description === 'compatibility-pair')
    expect(pairs).toHaveLength(3)
    expect(pairs.every((e) => e.payload?.origin === 'declaredVersion')).toBe(true)
    expect(entry.findings.length).toBe(typescript === compatible ? 0 : 1)
  }
})
test.each(['^19.0.0', '99.0.0', 'unknown'])('uncertain version %s is not incompatible', async (version) => {
  const entry = await evaluate(compatibility, {
    'package.json': { dependencies: { '@angular/core': version, typescript: '4.9.0' } }
  })
  expect(entry.result.assessment.assurance).toBe('unknown')
  expect(entry.findings).toHaveLength(0)
})

test('resolved and installed versions remain distinct across compatibility checks', async () => {
  const entry = await evaluate(compatibility, {
    'package.json': { dependencies: { '@angular/core': '^20.0.0', typescript: '^5.8.0' } },
    'package-lock.json': {
      lockfileVersion: 3,
      packages: {
        'node_modules/@angular/core': { version: '20.0.0' },
        'node_modules/typescript': { version: '5.8.1' }
      }
    },
    'node_modules/@angular/core/package.json': { name: '@angular/core', version: '20.0.0' },
    'node_modules/typescript/package.json': { name: 'typescript', version: '5.9.0' }
  })
  const pairs = entry.result.evidence.filter((e) => e.description === 'compatibility-pair')
  expect(pairs.find((e) => e.payload?.origin === 'resolvedVersion')?.payload?.compatible).toBe(true)
  expect(pairs.find((e) => e.payload?.origin === 'installedVersion')?.payload?.compatible).toBe(false)
  expect(entry.findings).toHaveLength(1)
})
test('mixed type and dynamic cycle is not a value-only cycle', async () => {
  const entry = await evaluate(circular, { 'a.ts': "import('./b')", 'b.ts': "import type { A } from './a'" })
  expect(entry.result.evidence.filter((e) => e.description === 'cycle').map((e) => e.payload?.kind)).toEqual([
    'combined'
  ])
})

test.each([
  ['a declared package', "import x from '@nestjs/common/decorators'"],
  ['a Node module', "import { join } from 'node:path'; import fs from 'fs'"],
  ['a required package', "const x = require('@nestjs/common')"],
  ['a package known by its types', "import express from 'express'"],
  ['an asset', "import './styles.scss'; import data from './data.json'"]
])('an import of %s cannot close a cycle', async (_, code) => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { '@nestjs/common': '1' }, devDependencies: { '@types/express': '1' } },
    'a.ts': code
  })
  expect(entry.result.assessment.limitations).toEqual([])
  expect(entry.result.assessment.assurance).toBe('verified')
})
test.each([
  ['an undeclared package', {}, "import 'left-pad'"],
  ['an alias of a declared name', { paths: { 'pkg/*': ['./missing/*'] } }, "import 'pkg/a'"],
  ['a folder under baseUrl', { baseUrl: './src' }, "import 'pkg/a'"]
])('%s stays unresolved', async (_, compilerOptions, code) => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { pkg: '1' } },
    'tsconfig.json': { compilerOptions },
    'src/pkg/a.ts': 'export {}',
    'a.ts': code
  })
  expect(entry.result.assessment.limitations).toContain('unresolved-import')
})
test('a required file closes a cycle', async () => {
  const entry = await evaluate(circular, { 'a.js': "require('./b')", 'b.js': "require('./a')" })
  expect(entry.findings[0]?.code).toBe('dependency-cycle')
})
test('more files than evidence kept still answer', async () => {
  const files = Object.fromEntries(
    Array.from({ length: 400 }, (_, i) => [`f${i}.ts`, i ? `import './f${i - 1}'` : 'export {}'])
  )
  const entry = await evaluate(circular, files)
  expect(entry.result.assessment.limitations).toEqual([])
  expect(entry.result.assessment.assurance).toBe('verified')
  expect(entry.result.evidence.length).toBeLessThanOrEqual(256)
})

test.each([
  [
    'a local module named like a Node one under baseUrl',
    {
      'tsconfig.json': { compilerOptions: { baseUrl: './src' } },
      'src/constants.ts': "import 'events/bus'",
      'src/events/bus.ts': "import 'constants'"
    }
  ],
  [
    'a package linked under another name',
    {
      'package.json': { dependencies: { shared: 'file:./lib' } },
      'lib/package.json': { name: '@o/lib' },
      'a.ts': "import 'shared'",
      'lib/index.ts': "import '../a'"
    }
  ],
  [
    'a folder an unread configuration may shorten',
    {
      'package.json': { dependencies: { utils: '1' } },
      'jsconfig.json': { compilerOptions: { baseUrl: 'src' } },
      'src/utils/a.js': "import 'utils/b'",
      'src/utils/b.js': "import 'utils/a'"
    }
  ],
  [
    'an asset name that is also code',
    { 'a.ts': "import './q.graphql'", 'q.graphql.ts': "import './a'", 'q.graphql.js': '' }
  ],
  [
    'a folder whose manifest names another entry',
    {
      'a.js': "require('./lib')",
      'lib/package.json': { main: 'main.js' },
      'lib/index.js': '',
      'lib/main.js': "require('../a')"
    }
  ]
])('never says there is no cycle with %s', async (_, files) => {
  const entry = await evaluate(circular, files)
  expect(entry.result.assessment.assurance === 'verified' && !entry.findings.length).toBe(false)
})
test('installed packages do not turn their names into local code', async () => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { '@angular/core': '1' } },
    'node_modules/@angular/core/package.json': { name: '@angular/core' },
    'a.ts': "import '@angular/core'"
  })
  expect(entry.result.assessment.assurance).toBe('verified')
})
test('a second file under another extension does not make an import ambiguous', async () => {
  const entry = await evaluate(circular, { 'a.ts': "import './c'", 'c.ts': '', 'c.mjs': '' })
  expect(entry.result.assessment.limitations).toEqual([])
})
test('a require is not an import a restriction covers', async () => {
  const entry = await evaluate(boundary, {
    '.eslintrc.json': { rules: { 'no-restricted-imports': ['error', 'lodash'] } },
    'a.js': "require('lodash')"
  })
  expect(entry.findings).toHaveLength(0)
})

test.each([
  ['a wrapper named like its package', { 'src/lib/redis.ts': "import 'redis'" }],
  ['types declared for a package', { 'src/types/express/index.d.ts': '', 'src/a.ts': "import 'express'" }],
  ['a Jest mock', { '__mocks__/axios.ts': '', 'src/a.ts': "import 'axios'" }],
  ['a file named like a Node module', { 'src/shared/util.ts': '', 'src/a.ts': "import 'util'" }],
  [
    'a catch-all alias',
    { 'tsconfig.json': { compilerOptions: { paths: { '*': ['node_modules/*'] } } }, 'a.ts': "import 'redis'" }
  ]
])('%s does not hide a package', async (_, files) => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { redis: '1', express: '1', axios: '1' } },
    ...files
  })
  expect(entry.result.assessment.limitations).not.toContain('unresolved-import')
})
test.each([
  ['its index', 'other/index', 'utils/index'],
  ['its index with an extension', 'other/index.js', 'utils/index.js']
])('a folder under baseUrl named through %s stays local', async (_, one, two) => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { utils: '1', other: '1' } },
    'tsconfig.json': { compilerOptions: { baseUrl: 'src' } },
    'src/utils/index.ts': `import '${one}'`,
    'src/other/index.ts': `import '${two}'`
  })
  expect(entry.result.assessment.assurance === 'verified' && !entry.findings.length).toBe(false)
})
test('an alias of a configuration that is not the resolved one stays local', async () => {
  const entry = await evaluate(circular, {
    'package.json': { dependencies: { utils: '1' } },
    'tsconfig.base.json': { compilerOptions: { paths: { 'utils/*': ['./u/*'] } } },
    'u/a.ts': "import 'utils/b'",
    'u/b.ts': "import 'utils/a'"
  })
  expect(entry.result.assessment.assurance === 'verified' && !entry.findings.length).toBe(false)
})

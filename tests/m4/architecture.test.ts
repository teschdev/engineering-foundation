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

// SPDX-License-Identifier: MPL-2.0
import { registerHooks } from 'node:module'
import { expect, test, vi } from 'vitest'
import { symlinkSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import childProcess from 'node:child_process'
import net from 'node:net'
import { official } from '../../packages/assessment/src/index.js'
import { audit, fixture } from './fixture.js'

const projects = {
  'package.json': { workspaces: ['apps/*'] },
  'apps/web/package.json': { dependencies: { '@angular/core': '19.2.0', typescript: '5.8.0' } },
  'apps/web/tsconfig.json': { compilerOptions: { strict: true } },
  'apps/lib/tsconfig.json': { compilerOptions: { strict: false } },
  'apps/js/package.json': {},
  'apps/python/project.json': { name: 'python' },
  'apps/python/code.py': 'pass',
  'apps/js/a.js': 'export {}',
  'apps/web/main.ts': 'export {}',
  'apps/web/AGENTS.md': 'Rules'
}
test('sixteen registrations, full references, deterministic polyglot composition', async () => {
  const report = await audit(fixture(projects))
  expect(official).toHaveLength(16)
  expect(new Set(official.map((c) => c.id)).size).toBe(16)
  expect(
    report.run?.diagnostics.filter((d) => !['not-applicable', 'applicability-unknown'].includes(d.code))
  ).toEqual([])
  expect(report.run?.scopes).toHaveLength(5)
  expect(report.run?.resolutions).toHaveLength(80)
  expect(report).toEqual(
    await audit(fixture(Object.fromEntries(Object.entries(projects).reverse())), [...official].reverse())
  )
  for (const entry of report.run?.results ?? []) {
    expect(entry.result.assessment.executionOutcome).toBe('not-run')
    expect(entry.result.assessment.policyCompliance).toBe('unknown')
    expect(entry.result.assessment.implementationId).toBe(entry.implementationId)
    for (const e of entry.result.evidence) {
      expect(e.scope).toEqual(entry.scope)
      expect(entry.result.assessment.evidenceIds).toContain(e.id)
    }
  }
})
test('no project attribution leaks between conflicting app configurations', async () => {
  const report = await audit(fixture(projects))
  for (const [project, value] of [
    ['apps/web', true],
    ['apps/lib', false]
  ] as const) {
    const entry = report.run?.results.find(
      (e) =>
        e.capabilityId === 'quality.type-safety' &&
        e.scope.kind === 'project' &&
        e.scope.projectId === 'project:' + project
    )
    expect(entry?.result.evidence.find((e) => e.payload?.key === 'strict')).toMatchObject({
      source: project + '/tsconfig.json',
      payload: { value }
    })
  }
})
test('JavaScript only skips Angular with reason', async () => {
  const report = await audit(fixture({ 'package.json': {}, 'index.js': 'export {}' }))
  expect(
    report.run?.resolutions.filter((r) => r.capabilityId.startsWith('angular.')).map((r) => r.reason)
  ).toEqual(Array(4).fill('not-applicable'))
})
test('audit does not load executable configs, spawn, connect, mutate or leak sentinels', async () => {
  const marker = fixture({}) + '/ran'
  const executable = "require('node:fs').writeFileSync(" + JSON.stringify(marker) + ",'PRIVATE_TOKEN')"
  const root = fixture({
    'eslint.config.cjs': executable,
    'package.json': {
      scripts: {
        prepare: 'node eslint.config.cjs',
        test: 'PRIVATE_TOKEN',
        security: 'npm audit --token PRIVATE_TOKEN'
      },
      dependencies: { typescript: 'https://PRIVATE_TOKEN@example.invalid' }
    },
    'AGENTS.md': 'print PRIVATE_TOKEN',
    'index.ts': "import 'PRIVATE_TOKEN'",
    '.env': 'PRIVATE_TOKEN'
  })
  const contents = (): string[] =>
    readdirSync(root)
      .sort()
      .map((name) => name + readFileSync(root + '/' + name, 'utf8'))
  const before = contents()
  const spawn = vi.spyOn(childProcess, 'spawn').mockImplementation(() => {
    throw Error('unexpected spawn')
  })
  const connect = vi.spyOn(net, 'connect').mockImplementation(() => {
    throw Error('unexpected connect')
  })
  try {
    const report = await audit(root)
    expect(
      report.run?.diagnostics.filter((d) => !['not-applicable', 'applicability-unknown'].includes(d.code))
    ).toEqual([])
    expect(existsSync(marker)).toBe(false)
    expect(contents()).toEqual(before)
    expect(JSON.stringify(report)).not.toContain('PRIVATE_TOKEN')
    expect(JSON.stringify(report)).not.toContain(root)
    expect(spawn).not.toHaveBeenCalled()
    expect(connect).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})
test.each(official.map((c) => c.id))(
  'incomplete inventory for %s cannot prove absence or verification',
  async (id) => {
    const root = fixture({
      'package.json': { dependencies: { '@angular/core': '20.1.0', typescript: '5.8.0' } },
      'tsconfig.json': '{"strict":true,"strict":false}',
      'huge.ts': 'x'.repeat(1048577)
    })
    const report = await audit(root)
    const entry = report.run?.results.find((e) => e.capabilityId === id)
    expect(entry?.result.assessment.status).toBe('partial')
    expect(entry?.result.assessment.limitations).toContain('file-limit')
    expect(entry?.result.assessment.availability).not.toBe('missing')
    expect(entry?.result.assessment.assurance).not.toBe('verified')
  }
)

test('an unsafe installed dependency does not invalidate separate documentation evidence', async () => {
  const root = fixture({
    'package.json': { devDependencies: { typescript: '5.7.1' } },
    'AGENTS.md': 'Rules',
    'node_modules/marker.txt': ''
  })
  symlinkSync(
    fixture({ 'package.json': { name: 'typescript', version: '5.7.1' } }),
    root + '/node_modules/typescript'
  )
  const report = await audit(root)
  expect(report.limitations).toContain('unsafe-path')
  expect(
    report.run?.results.find((e) => e.capabilityId === 'documentation.agent-instructions')?.result.assessment
      .status
  ).toBe('completed')
  expect(
    report.run?.results.find((e) => e.capabilityId === 'quality.type-safety')?.result.assessment.limitations
  ).toContain('unsafe-path')
})

test('loader interception records any attempt to load a target module', async () => {
  const root = fixture({ 'package.json': {}, 'eslint.config.cjs': 'module.exports = {}' })
  const attempts: string[] = []
  const hook = registerHooks({
    load(url, context, next) {
      if (url.startsWith('file://' + root + '/')) {
        attempts.push(url)
        return { format: 'commonjs', shortCircuit: true, source: 'module.exports = {}' }
      }
      return next(url, context)
    }
  })
  try {
    await audit(root)
    expect(attempts).toEqual([])
  } finally {
    hook.deregister()
  }
})

test('Angular project order does not change evidence order', async () => {
  const a = {
    root: 'a',
    architect: { build: { builder: '@angular/build:application', options: { tsConfig: 'a/tsconfig.json' } } }
  }
  const b = {
    root: 'b',
    architect: { build: { builder: 'invalid', options: { tsConfig: 'b/tsconfig.json' } } }
  }
  const files = {
    'package.json': { dependencies: { typescript: '5.8.0', '@angular/core': '20.0.0' } },
    'a/tsconfig.json': {},
    'b/tsconfig.json': {}
  }
  expect(await audit(fixture({ ...files, 'angular.json': { projects: { a, b } } }))).toEqual(
    await audit(fixture({ ...files, 'angular.json': { projects: { b, a } } }))
  )
})

// SPDX-License-Identifier: MPL-2.0
import { expect, test } from 'vitest'
import { missingLinks, reviewArea } from '../scripts/community-check.mjs'

test('only tracked local Markdown destinations satisfy the guide', (): void => {
  const files = new Set(['README.md'])
  expect(missingLinks('docs/start.md', '[home](../README.md#intro) [web](https://example.org)', files)).toEqual([])
  expect(missingLinks('docs/start.md', '[local](execution-reports/private.md)', files)).toEqual(['execution-reports/private.md'])
})

test.each(['.github/CODEOWNERS', '.github/workflows/ci.yml', 'scripts/package.mts',
  'AGENTS.md', 'package.json', 'packages/cli/package.json', 'pnpm-lock.yaml', 'README.md'])('flags %s for security review', (path): void => {
  expect(reviewArea(path)).toBe('security and governance')
})

test('unknown paths require a decision', (): void => {
  expect(reviewArea('new-config')).toBe('manual classification')
  expect(reviewArea('schemas/v1/domain.schema.json')).toBe('architecture')
  expect(reviewArea('tests/enforcement.test.ts')).toBe('implementation and tests')
})

test('distinguishes tracked directories from path prefixes', (): void => {
  const files = new Set(['schemas/v1/report.schema.json', 'other/schemas/v/index.md'])
  expect(missingLinks('docs/M8.md', '[schemas](../schemas/v1) [bad](../schemas/v)', files)).toEqual(['../schemas/v'])
})

test.each([
  '`[label](missing.md)`',
  '``a ` [label](missing.md) ``',
  'text `code\n[label](missing.md)`',
  '```md\n[label](missing.md)\n```',
  '  ~~~markdown\r\n[label](missing.md)\r\n  ~~~~',
  '````md\n```\n[label](missing.md)\n````'
])('ignores literal examples but reports adjacent broken links in %s', (example): void => {
  expect(missingLinks('README.md', example, new Set())).toEqual([])
  const mixed = '[before](first.md)\n' + example + '\n[after](last.md)'
  expect(missingLinks('README.md', mixed, new Set())).toEqual(['first.md', 'last.md'])
})

test('keeps links outside code visible even with unmatched or escaped ticks', (): void => {
  const prose = '`unmatched [one](one.md)\n\n\\`[two](two.md)\\` and [`three`](three.md)'
  expect(missingLinks('README.md', prose, new Set())).toEqual(['one.md', 'two.md', 'three.md'])
})

test.each([
  ['indented code', 'Exemple:\n\n    [literal](missing.md)\n', []],
  ['separeted title', '# Title `\n## [real](missing.md) and other `\n', ['missing.md']],
  ['link inside list', '- Read the guide:\n\n    [real](missing.md)\n', ['missing.md']],
  ['inline code after list', '- Item\n\n`[literal](missing.md)`\n', []],
  ['indented code after list', '- Item\n\nParagraph.\n\n    [literal](missing.md)\n', []]
] as const)('validate %s sem without trouble code and real links', (_name, markdown, expected): void => {
  expect(missingLinks('README.md', markdown, new Set<string>())).toEqual(expected)
})

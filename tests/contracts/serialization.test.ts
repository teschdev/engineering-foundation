// SPDX-License-Identifier: MPL-2.0
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'
import type { DomainDocument } from '../../packages/contracts/src/index.js'
import {
  assessment, capability, evidence, finding, language, moduleId, policy, project,
  scope, secondProject, validate, workspace, implementationIds
} from './fixtures.js'

const examples: readonly DomainDocument['data'][] = [
  workspace, { ...workspace, projects: [project, secondProject] },
  project, { ...project, technologies: [] }, language,
  { ...language, category: 'future-tool', id: 'unrecognized', name: 'Unrecognized' },
  scope, { kind: 'workspace', workspaceId: workspace.id },
  { ...scope, kind: 'module', moduleId },
  { kind: 'file', workspaceId: workspace.id, relativePath: 'README.md' },
  capability, policy, { ...policy, requirement: 'optional' }, { ...policy, requirement: 'disabled' },
  { ...policy, requirement: 'recommended' }, assessment, evidence, finding,
  { workspace, scope }, { assessment, evidence: [evidence] },
  { applicability: 'unknown', limitations: ['Insufficient context'] }
]

test.each(examples)('round-trips document %#', (data): void => {
  const document: DomainDocument = { schemaVersion: '1', data }
  const decoded: unknown = JSON.parse(JSON.stringify(document))
  expect(validate(decoded), JSON.stringify(validate.errors)).toBe(true)
  expect(decoded).toStrictEqual(document)
})

test.each(examples)('rejects incomplete document %#', (data): void => {
  const incomplete = Object.fromEntries(Object.entries(data).filter(([key]) =>
    !['id', 'kind', 'capabilityId', 'workspace', 'assessment', 'applicability'].includes(key)))
  expect(validate({ schemaVersion: '1', data: incomplete })).toBe(false)
})

test.each([
  { ...workspace, projects: 'lib' }, { ...workspace, metadata: { bad: (): number => 1 } },
  { ...project, relativePath: '../escape' }, { ...language, installedVersion: { state: 'known' } },
  { ...capability, id: ' ' }, { ...capability, layer: 'framework' },
  { ...scope, projectId: undefined }, { ...scope, moduleId },
  { ...policy, requirement: 'mandatory' }, { ...policy, expectedAssurance: 'unknown' },
  { ...assessment, applicability: 'not-applicable' }, { ...assessment, assurance: 'passing' },
  { ...assessment, availability: 'absent' }, { ...assessment, status: 'pass' },
  { ...assessment, controlHealth: 'ok' }, { ...assessment, executionOutcome: 'passed' },
  { ...assessment, policyCompliance: 'accepted' }, { ...assessment, applicability: 'maybe' },
  { ...evidence, collectedAt: 'yesterday' }, { ...evidence, token: 'unexpected' },
  { ...finding, category: 'warning' }, { ...finding, evidenceIds: [42] }
])('rejects invalid data %#', (data): void => {
  expect(validate({ schemaVersion: '1', data })).toBe(false)
})

test('rejects unsupported versions', (): void => {
  expect(validate({ schemaVersion: '2', data: workspace })).toBe(false)
})

test('distinct implementations can assess the same definition', (): void => {
  const assessments = implementationIds.map(implementationId => ({ ...assessment, implementationId }))
  expect(new Set(implementationIds).size).toBe(2)
  for (const data of assessments) {
    expect(data.capabilityId).toBe(capability.id)
    expect(validate({ schemaVersion: '1', data })).toBe(true)
  }
})

test('strict schema compilation rejects malformed definitions', (): void => {
  expect(() => new Ajv2020({ strict: true }).compile({ type: 'object', required: 'id' })).toThrow()
})

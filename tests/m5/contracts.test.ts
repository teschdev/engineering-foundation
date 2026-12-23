// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { Ajv2020 } from 'ajv/dist/2020.js'
import { expect, test } from 'vitest'

const ajv = new Ajv2020({ strict: true })
ajv.addSchema(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
const valid = ajv.compile({ $ref: 'urn:eft:domain:v1#/$defs/PolicyDefinition' })
const rule = {
  id: 'lint',
  version: '0.1.0',
  capabilityId: 'quality.lint',
  scope: { kind: 'workspace', workspaceId: 'w' },
  requirement: 'required',
  expectedAssurance: 'configured',
  parameters: {}
}
const definition = {
  reference: { policyId: 'community', policyVersion: '0.1.0' },
  name: 'Community',
  description: 'Foundation',
  origin: 'official',
  requirements: [rule]
}
test('policy collection nests unchanged v1 requirements', () => {
  expect(valid(JSON.parse(JSON.stringify(definition)))).toBe(true)
  expect(ajv.validate('urn:eft:domain:v1', { schemaVersion: '1', data: rule })).toBe(true)
  expect(ajv.validate('urn:eft:domain:v1', { schemaVersion: '1', data: definition })).toBe(false)
})
test.each([
  { requirements: [] },
  { origin: '' },
  { script: 'run' },
  { requirements: [{ ...rule, expectedAssurance: 'unknown' }] },
  { requirements: [{ ...rule, version: 'latest' }] }
])('reject invalid definition %j', (patch) => {
  expect(valid({ ...definition, ...patch })).toBe(false)
})

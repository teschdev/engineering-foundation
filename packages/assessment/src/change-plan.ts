// SPDX-License-Identifier: MPL-2.0
import { Ajv2020 } from 'ajv/dist/2020.js'
import { booleanKeys, checkPlan, documentTemplates, type ChangePlan } from '@eft/core'
import { writeOutside } from '@eft/infrastructure'

export const changePlanLimit = 8388608

const text = { type: 'string', maxLength: 4096 }
const list = (items: object): object => ({ type: 'array', maxItems: 4096, items })
const closed = (properties: Record<string, object>): object => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties
})
const id = { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' }
const scope = {
  oneOf: [
    closed({ kind: { const: 'workspace' }, workspaceId: text }),
    closed({ kind: { const: 'project' }, workspaceId: text, projectId: text })
  ]
}
const target = closed({ scope, capabilityId: text })
const insert = closed({
  kind: { enum: ['insert-boolean', 'replace-boolean'] },
  path: text,
  key: { enum: booleanKeys },
  value: { const: true },
  beforeDigest: id,
  afterDigest: id
})
const create = closed({ kind: { const: 'create-document' }, path: text, contentDigest: id })
const offset = { type: 'integer', minimum: 0 }
const load = closed({
  kind: { const: 'load-config' },
  path: text,
  style: { enum: ['esm', 'commonjs'] },
  importAt: offset,
  spreadAt: offset,
  beforeDigest: id,
  afterDigest: id
})
const insertPreview = {
  ...closed({
    path: text,
    key: { enum: booleanKeys },
    line: { type: 'integer', minimum: 1 },
    before: { enum: ['absent', false] },
    after: { const: true },
    addedLine: text,
    risk: text
  }),
  properties: {
    path: text,
    key: { enum: booleanKeys },
    line: { type: 'integer', minimum: 1 },
    before: { enum: ['absent', false] },
    after: { const: true },
    addedLine: text,
    risk: text,
    usedBy: { type: 'array', minItems: 1, items: text }
  }
}
const documentPreview = closed({
  path: text,
  template: { enum: Object.keys(documentTemplates) },
  content: text,
  mode: { const: '0644' }
})
const loadPreview = closed({
  path: text,
  line: { type: 'integer', minimum: 1 },
  addedLines: { type: 'array', minItems: 2, maxItems: 2, items: text },
  risk: text
})
const schema = closed({
  format: { const: 'urn:eft:change-plan' },
  version: { const: '1.0.0' },
  semanticId: id,
  digest: id,
  createdAt: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' },
  content: closed({
    baselineSemanticId: id,
    contracts: { const: 'urn:eft:domain:v1' },
    eftVersion: text,
    policy: closed({ policyId: text, policyVersion: text }),
    projects: list(closed({ id: text, path: text })),
    intents: list(
      closed({
        target,
        classification: {
          enum: [
            'automatic-after-consent',
            'assisted',
            'manual',
            'investigation-required',
            'unsupported',
            'conflicting'
          ]
        },
        operationId: { oneOf: [{ type: 'null' }, id] },
        deferred: { type: 'boolean' }
      })
    ),
    conflicts: list(
      closed({
        reason: {
          enum: [
            'contradictory-observation',
            'distinct-effects',
            'path-collision',
            'missing-prerequisite',
            'dependency-cycle'
          ]
        },
        operationIds: list(id),
        paths: list(text)
      })
    ),
    operations: list(
      closed({
        id,
        effect: { oneOf: [insert, create, load] },
        requires: list(id),
        targets: list(target),
        preview: { oneOf: [insertPreview, documentPreview, loadPreview] }
      })
    )
  })
})
const validate = new Ajv2020({ strict: true }).compile<ChangePlan>(schema)

/** Writes a validated plan outside the inspected project, never over an existing file. */
export async function exportChangePlan(root: string, destination: string, plan: ChangePlan): Promise<void> {
  if (!validate(plan)) throw Error('invalid-change-plan')
  await checkPlan(plan)
  const serialized = JSON.stringify(plan) + '\n'
  if (new TextEncoder().encode(serialized).length > changePlanLimit) throw Error('artifact-too-large')
  writeOutside(root, destination, serialized)
}

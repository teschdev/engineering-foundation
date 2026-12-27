// SPDX-License-Identifier: MPL-2.0
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { Evidence } from '@eft/contracts'
import {
  canonicalJson,
  checkBaseline,
  sealBaseline,
  type Baseline,
  type BaselineContent,
  type BaselineEvidence,
  type BaselineObservation,
  type BaselineReference,
  type BaselineRevision
} from '@eft/core'
import { parseArtifact, readArtifact, writeOutside } from '@eft/infrastructure'
import { createAudit } from './audit.js'
import { createPolicyEvaluator } from './community.js'

export const baselineLimit = 8388608

const text = { type: 'string', maxLength: 4096 }
const list = (items: object): object => ({ type: 'array', maxItems: 4096, items })
const closed = (properties: Record<string, object>, optional: readonly string[] = []): object => ({
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties).filter((name) => !optional.includes(name)),
  properties
})
const id = { type: 'string', pattern: '^sha256:[a-f0-9]{64}$' }
const identifier = { type: 'string', maxLength: 16384 }
const scope = {
  oneOf: [
    closed({ kind: { const: 'workspace' }, workspaceId: text }),
    closed({ kind: { const: 'project' }, workspaceId: text, projectId: text })
  ]
}
const nullable = { type: ['string', 'null'], maxLength: 4096 }
// Every reason the engine can give, plus the two that capture adds.
const reasons = [
  'unknown-capability', 'no-implementation', 'invalid-selection', 'unsupported-context',
  'compatibility-unknown', 'compatibility-error', 'invalid-compatibility', 'applicability-error',
  'invalid-applicability', 'applicability-unknown', 'not-applicable', 'ambiguous-implementation',
  'execution-error', 'invalid-result', 'inconsistent-result', 'orphan-reference', 'duplicate-evidence',
  'duplicate-finding', 'unsupported-assurance', 'unsupported-compliance', 'conflicting-results',
  'execution-failed', 'unresolved'
]
/** Closed values come from the trusted domain schema, so unknown variants are rejected. */
function envelope(domainSchema: object): object {
  const defs = (domainSchema as { $defs: Record<string, { enum?: string[] }> }).$defs
  const one = (name: string): object => {
    const values = defs[name]?.enum
    if (!values) throw Error('invalid-domain-schema')
    return { enum: values }
  }
  const evidence = list(
    closed(
      { type: one('EvidenceType'), source: text, description: text, location: text, payload: { type: 'object' } },
      ['location', 'payload']
    )
  )
  const state = closed({
    applicability: { enum: ['applicable', 'unknown'] },
    availability: one('Availability'),
    assurance: one('Assurance'),
    controlHealth: one('ControlHealth'),
    executionOutcome: one('ExecutionOutcome'),
    status: one('AssessmentStatus')
  })
  return closed(
    {
      format: { const: 'urn:eft:baseline' },
      version: { const: '1.0.0' },
      semanticId: id,
      digest: id,
      capturedAt: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' },
      revision: closed({ id: text, source: text }),
      references: list(
        closed({
          scope,
          capabilityId: text,
          implementationId: nullable,
          evidenceIds: list(identifier),
          findingIds: list(identifier)
        })
      ),
      content: closed({
        contracts: { const: 'urn:eft:domain:v1' },
        eftVersion: text,
        policy: closed({ policyId: text, policyVersion: text }),
        coverage: closed({ limitations: list(text), projects: list(closed({ id: text, path: text })) }),
        observations: list(
          closed({
            scope,
            capabilityId: text,
            implementationId: nullable,
            state: { oneOf: [{ type: 'null' }, state] },
            reason: { enum: [null, ...reasons] },
            limitations: list(text),
            evidence,
            findings: list(
              closed({ code: text, category: one('FindingCategory'), severity: one('FindingSeverity'), evidence })
            )
          })
        ),
        decisions: list(
          closed({
            scope,
            capabilityId: text,
            requirement: one('PolicyRequirement'),
            expectedAssurance: { enum: ['none', 'configured', 'verified', 'enforced'] },
            compliance: one('PolicyCompliance'),
            reasons: list(text)
          })
        )
      })
    },
    ['revision']
  )
}

// Line numbers move with unrelated edits, so they are not part of an observation.
function portable({ type, source, description, location, payload }: Evidence): BaselineEvidence {
  const kept = payload && Object.fromEntries(Object.entries(payload).filter(([name]) => name !== 'lines'))
  return {
    type,
    source,
    description,
    ...(location === undefined || /^line \d+$/u.test(location) ? {} : { location }),
    ...(kept === undefined ? {} : { payload: kept })
  }
}

export interface CaptureRequest {
  readonly root: string
  readonly eftVersion: string
  readonly revision?: BaselineRevision
}
export interface Baselines {
  capture: (request: CaptureRequest) => Promise<Baseline>
  export: (root: string, destination: string, baseline: Baseline) => Promise<void>
  load: (path: string) => Promise<Baseline>
}

// Only pass the trusted EFT domain schema, never a file from the audited directory.
export function createBaselines(domainSchema: object, clock: () => Date = () => new Date()): Baselines {
  const validate = new Ajv2020({ strict: true, allowUnionTypes: true }).compile<Baseline>(envelope(domainSchema))
  async function verified(value: unknown): Promise<Baseline> {
    if (!validate(value)) throw Error('invalid-baseline')
    await checkBaseline(value)
    return value
  }
  async function capture({ root, eftVersion, revision }: CaptureRequest): Promise<Baseline> {
    const data = await createAudit(domainSchema, clock)(root)
    const { workspace, run } = data
    for (const code of ['invalid-root', 'unsupported-platform', 'unreadable-root', 'entry-limit', 'project-limit'])
      if (data.limitations.includes(code)) throw Error(code)
    if (!workspace || !run) throw Error('unrecognized-workspace')
    const evaluator = createPolicyEvaluator(domainSchema)
    const definition = evaluator.community(workspace)
    const key = (...parts: unknown[]): string => canonicalJson(parts)
    const results = new Map(
      run.results.map((r) => [key(r.scope, r.capabilityId, r.implementationId), r] as const)
    )
    const references: BaselineReference[] = []
    const observations: BaselineObservation[] = run.resolutions.flatMap((resolution) => {
      const { scope, capabilityId, selected } = resolution
      const empty = { scope, capabilityId, limitations: [], evidence: [], findings: [] }
      if (!selected.length) {
        // Why nothing was selected, as each candidate explained it.
        const limitations = [
          ...new Set(resolution.candidates.flatMap((c) => c.applicability?.limitations ?? []))
        ]
        const reason = resolution.reason ?? 'unresolved'
        return [{ ...empty, limitations, implementationId: null, state: null, reason }]
      }
      return selected.map((implementationId): BaselineObservation => {
        const execution = results.get(key(scope, capabilityId, implementationId))
        if (!execution) return { ...empty, implementationId, state: null, reason: 'execution-failed' }
        const { assessment, evidence } = execution.result
        references.push({
          scope,
          capabilityId,
          implementationId,
          evidenceIds: evidence.map((e) => e.id),
          findingIds: execution.findings.map((f) => f.id)
        })
        const observed = new Map(evidence.map((e) => [e.id, portable(e)] as const))
        return {
          scope,
          capabilityId,
          implementationId,
          state: {
            applicability: assessment.applicability,
            availability: assessment.availability,
            assurance: assessment.assurance,
            controlHealth: assessment.controlHealth,
            executionOutcome: assessment.executionOutcome,
            status: assessment.status
          },
          reason: null,
          limitations: assessment.limitations,
          // Clocks and positional identifiers stay out of the semantic content.
          evidence: [...observed.values()],
          findings: execution.findings.map(({ code, category, severity, evidenceIds }) => ({
            code,
            category,
            severity,
            evidence: evidenceIds.flatMap((id) => observed.get(id) ?? [])
          }))
        }
      })
    })
    const content: BaselineContent = {
      contracts: 'urn:eft:domain:v1',
      eftVersion,
      policy: { ...definition.reference },
      coverage: {
        limitations: [
          // Parser offsets move with whitespace. The assessments already drop these entries.
          ...data.limitations.filter((code) => !code.startsWith('invalid-key:')),
          ...run.diagnostics.filter((d) => d.phase !== 'resolution').map((d) => 'engine-' + d.code)
        ],
        projects: workspace.projects.map((p) => ({ id: p.id, path: p.relativePath }))
      },
      observations,
      decisions: evaluator.evaluate(workspace, run, definition).map((e) => ({
        scope: e.requirement.scope,
        capabilityId: e.requirement.capabilityId,
        requirement: e.requirement.requirement,
        expectedAssurance: e.requirement.expectedAssurance,
        compliance: e.compliance,
        reasons: [...e.reasons]
      }))
    }
    // Round-trip so a captured baseline is always one that load() accepts.
    const sealed = await sealBaseline(content, clock().toISOString(), {
      references,
      ...(revision === undefined ? {} : { revision })
    })
    return verified(parseArtifact(serialize(sealed)))
  }
  function serialize(baseline: Baseline): string {
    const serialized = JSON.stringify(baseline) + '\n'
    if (new TextEncoder().encode(serialized).length > baselineLimit) throw Error('artifact-too-large')
    return serialized
  }
  return {
    capture,
    async export(root: string, destination: string, baseline: Baseline): Promise<void> {
      await verified(baseline)
      writeOutside(root, destination, serialize(baseline))
    },
    load: async (path) => verified(readArtifact(path, baselineLimit))
  }
}

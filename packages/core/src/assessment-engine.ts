// SPDX-License-Identifier: MPL-2.0
import type { CapabilityDefinition, CapabilityImplementation } from '@eft/contracts'
import type {
  AssessmentEngine,
  AssessmentRequest,
  AssessmentRun,
  AssessmentValidators,
  CapabilityResolution,
  EngineDiagnostic,
  Execution
} from './operations.js'
import { register, validators } from './registry.js'
import { prepare, scopeKey } from './request.js'
import { resolve } from './resolution.js'
import { consolidate, decode, inconsistency, ordered } from './integrity.js'

export function createAssessmentEngine(
  definitions: readonly CapabilityDefinition[],
  implementations: readonly CapabilityImplementation[],
  validation: AssessmentValidators
): AssessmentEngine {
  const v = validators(validation)
  const registry = register(definitions, implementations, v)
  async function run(request: AssessmentRequest): Promise<AssessmentRun> {
    const { workspace, scopes, capabilityIds, selections } = prepare(
      request,
      registry.definitions.map((d) => d.id),
      v
    )
    const diagnostics: EngineDiagnostic[] = []
    const resolutions: CapabilityResolution[] = []
    const entries: Execution[] = []
    for (const scope of scopes) {
      const context = Object.freeze({ workspace, scope })
      for (const capabilityId of capabilityIds) {
        const resolution = resolve(
          context,
          capabilityId,
          registry.definition(capabilityId) !== undefined,
          registry.implementations.filter((item) => item.capabilityId === capabilityId),
          selections.filter((s) => s.capabilityId === capabilityId && scopeKey(s.scope) === scopeKey(scope)),
          v,
          diagnostics
        )
        resolutions.push(resolution)
        for (const implementationId of resolution.selected) {
          const target = { scope, capabilityId, implementationId }
          const item = registry.implementation(implementationId)
          if (!item) throw new Error('broken-registry')
          let raw: unknown
          try {
            raw = await item.assess(context)
          } catch {
            diagnostics.push({ ...target, phase: 'execution', code: 'execution-error' })
            continue
          }
          const decoded = decode(raw, v)
          if (!decoded) {
            diagnostics.push({ ...target, phase: 'validation', code: 'invalid-result' })
            continue
          }
          const entry = { ...target, ...decoded }
          const code = inconsistency(entry)
          if (code) diagnostics.push({ ...target, phase: 'validation', code })
          else entries.push(ordered(entry))
        }
      }
    }
    const results = consolidate(entries, diagnostics)
    return { workspaceId: workspace.id, scopes, capabilityIds, resolutions, results, diagnostics }
  }
  return Object.freeze({ ...registry, run })
}

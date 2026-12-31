// SPDX-License-Identifier: MPL-2.0
import { domainGuards } from './guards.js'
import type {
  AssessmentContext,
  AssessmentScope,
  CapabilityDefinition,
  CapabilityImplementation,
  Evidence,
  Finding,
  EvidenceId,
  FindingId,
  Assurance,
  Availability,
  Workspace
} from '@eft/contracts'
import { createAssessmentEngine, type AssessmentRun } from '@eft/core'
import { inventory, identify, type Discovery } from '@eft/discovery'
import type { Snapshot } from '@eft/infrastructure'
import { required, type ProtectionObservation, type Observer, type View } from '@eft/adapter-repository'

import type { Check } from './check.js'
import { official } from './catalog.js'
import { notes, type Note } from './notes.js'
export { official, type ProtectionObservation }
export type { Check }

function projectView(data: Snapshot, { workspace, scope }: AssessmentContext): View {
  const project =
    scope.kind === 'project' ? workspace.projects.find((p) => p.id === scope.projectId) : undefined
  const root = project?.relativePath ?? '.'
  const nested = workspace.projects.filter(
    (p) => p.relativePath !== '.' && p !== project && (root === '.' || p.relativePath.startsWith(root + '/'))
  )
  return {
    files: data.files,
    texts: data.texts,
    blocked: data.blocked,
    root,
    workspace: !project,
    technologies: project?.technologies ?? workspace.technologies,
    owns: (path) =>
      !project ||
      ((root === '.' || path.startsWith(root + '/')) &&
        !nested.some((p) => path.startsWith(p.relativePath + '/'))),
    technologiesAt: (path) =>
      workspace.projects
        .filter((p) => p.relativePath === '.' || path.startsWith(p.relativePath + '/'))
        .sort((a, b) => b.relativePath.length - a.relativePath.length)[0]?.technologies ??
      workspace.technologies
  }
}

export interface Audit extends Discovery {
  run?: AssessmentRun
  notes?: readonly Note[]
}

// Only pass the trusted EFT schema, never a file from the audited directory.
export function createAudit(
  schema: object,
  clock: () => Date = () => new Date()
): (root: string, checks?: readonly Check[], observation?: ProtectionObservation) => Promise<Audit> {
  const { guard, validators } = domainGuards(schema)
  const workspaceGuard = guard<Workspace>('Workspace')
  const evidenceGuard = guard<EvidenceId>('EvidenceId')
  const findingGuard = guard<FindingId>('FindingId')

  return async (root, checks = official, observation) => {
    const data = inventory(root)
    const discovery = identify(data)
    const workspace = discovery.workspace
    if (!workspace) return discovery
    if (!workspaceGuard(workspace)) throw Error('invalid-workspace')
    if (workspace.projects.length > 128)
      return { limitations: [...discovery.limitations, 'project-limit'].sort() }
    const inventoryIssues = [...data.issues].filter((code) => !code.startsWith('invalid-key:'))
    const probesOnly = [...data.blocked].every((path) => path.split('/').includes('node_modules'))
    const generalIssues = inventoryIssues.filter((code) => code !== 'unsafe-path' || !probesOnly)
    const collectedAt = clock().toISOString()
    const definitions: CapabilityDefinition[] = []
    const implementations: CapabilityImplementation[] = []
    for (const check of checks) {
      const { id, name, description, layer } = check
      const implementationId = check.adapter + '.' + id
      if (!validators.isCapabilityId(id) || !validators.isImplementationId(implementationId))
        throw Error('invalid-id')
      definitions.push({ id, name, description, layer, category: id.split('.')[0] ?? id, version: '0.1.0' })
      implementations.push({
        id: implementationId,
        capabilityId: id,
        supports: ({ scope }) => scope.kind === 'workspace' || scope.kind === 'project',
        applicability(context) {
          const view = projectView(data, context)
          if (check.workspaceOnly && !view.workspace)
            return {
              applicability: 'not-applicable',
              applicabilityReason: 'workspace control',
              limitations: []
            }
          const nxProject = view.files.has((view.root === '.' ? '' : view.root + '/') + 'project.json')
          const ecosystem = check.adapter === 'javascript' || check.adapter === 'typescript'
          if (
            ecosystem &&
            !view.technologies.some((t) => ['javascript', 'typescript', 'angular'].includes(t.id)) &&
            ![...view.texts.keys()].some((p) => view.owns(p) && /\.[cm]?[jt]sx?$/.test(p)) &&
            !nxProject
          ) {
            return { applicability: 'unknown', limitations: ['unsupported-ecosystem'] }
          }
          const tech = check.technology
          if (tech && !view.technologies.some((t) => t.id === tech)) {
            if (view.workspace && workspace.projects.some((p) => p.technologies.some((t) => t.id === tech))) {
              return { applicability: 'unknown', limitations: ['project-only-technology'] }
            }
            if (tech === 'angular' && nxProject)
              return { applicability: 'unknown', limitations: ['inconclusive-nx-framework'] }
            // Presence-only ecosystems say nothing about script files found beside them.
            const signals = view.technologies.filter(
              (t) => t.category !== 'ecosystem' || t.id === 'javascript'
            )
            const scripts = [...view.texts.keys()].some((p) => view.owns(p) && /\.[cm]?[jt]sx?$/.test(p))
            if (generalIssues.length || !view.technologies.length || (!signals.length && scripts))
              return { applicability: 'unknown', limitations: ['insufficient-technology-signals'] }
            return {
              applicability: 'not-applicable',
              applicabilityReason: 'outside technology scope',
              limitations: []
            }
          }
          return { applicability: 'applicable', limitations: [] }
        },
        async assess(context) {
          const { scope } = context
          const evidence: Evidence[] = []
          const findings: Finding[] = []
          const dependsOnVersions =
            id === 'angular.compatibility' ||
            id === 'quality.lint' ||
            id === 'quality.type-safety' ||
            id === 'angular.template-type-safety'
          const limitations = new Set(dependsOnVersions ? inventoryIssues : generalIssues)
          // Keep the original inventory warning and distinguish blocked dependency probes.
          if (
            (id === 'quality.type-safety' || id === 'angular.template-type-safety') &&
            probesOnly &&
            data.blocked.size &&
            limitations.has('unsafe-path')
          )
            limitations.add('unsafe-path-probes-only')
          const key = [
            implementationId,
            scope.workspaceId,
            scope.kind,
            scope.kind === 'project' ? scope.projectId : ''
          ]
          const state: { availability: Availability; assurance: Assurance } = {
            availability: 'unknown',
            assurance: 'unknown'
          }
          let last: EvidenceId | undefined
          const observer: Observer = {
            control(a, g) {
              state.availability = a
              state.assurance = g
            },
            limit(code) {
              limitations.add(code)
            },
            fact(source, description, payload = {}, type = 'static-analysis', location, observedAt) {
              last = undefined
              if (evidence.length >= 256) {
                limitations.add('evidence-limit')
                return
              }
              const eid = JSON.stringify([...key, 'evidence', source, description, evidence.length])
              if (!evidenceGuard(eid)) throw Error('invalid-evidence-id')
              last = eid
              evidence.push({
                id: eid,
                capabilityId: id,
                scope,
                source,
                description,
                collectedAt,
                payload,
                type,
                ...(location ? { location } : {}),
                ...(observedAt ? { observedAt } : {}),
                limitations: []
              })
            },
            finding(code, category) {
              if (!last) return
              const fid = JSON.stringify([...key, 'finding', code, findings.length])
              if (!findingGuard(fid)) throw Error('invalid-finding-id')
              findings.push({
                id: fid,
                code,
                category,
                capabilityId: id,
                scope,
                evidenceIds: [last],
                severity: category === 'violation' ? 'medium' : 'info',
                description: code,
                limitations: []
              })
            }
          }
          const view = projectView(data, context)
          if (check.inspect === required && observation) {
            const valid =
              observation.root === root &&
              observation.branch === 'main' &&
              typeof observation.revision === 'string' &&
              /^[a-f0-9]{40}$/.test(observation.revision) &&
              typeof observation.observedAt === 'string' &&
              Number.isFinite(Date.parse(observation.observedAt)) &&
              new Date(observation.observedAt).toISOString() === observation.observedAt &&
              Date.parse(observation.observedAt) <= Date.parse(collectedAt) &&
              typeof observation.protected === 'boolean' &&
              Number.isSafeInteger(observation.requiredChecks) &&
              observation.requiredChecks >= 0 &&
              (observation.protected || observation.requiredChecks === 0) &&
              (observation.historicalCheck === undefined ||
                observation.historicalCheck === 'pass' ||
                observation.historicalCheck === 'fail')
            if (!valid) observer.limit('invalid-branch-observation')
            required(view, observer, valid ? observation : undefined)
          } else check.inspect(view, observer)
          if (!evidence.length) limitations.add('insufficient-evidence')
          const gaps = [...limitations].sort()
          if (gaps.length && (state.assurance === 'verified' || state.availability === 'missing')) {
            observer.control(state.availability === 'present' ? 'present' : 'unknown', 'unknown')
          }
          return {
            result: {
              assessment: {
                capabilityId: id,
                scope,
                implementationId,
                ...state,
                applicability: 'applicable',
                controlHealth: 'unknown',
                executionOutcome: 'not-run',
                policyCompliance: 'unknown',
                status: gaps.length ? 'partial' : 'completed',
                limitations: gaps,
                evidenceIds: evidence.map((e) => e.id)
              },
              evidence: evidence.map((e) => ({ ...e, limitations: gaps }))
            },
            findings: findings.map((f) => ({ ...f, limitations: gaps }))
          }
        }
      })
    }
    const scopes: AssessmentScope[] = [
      { kind: 'workspace', workspaceId: workspace.id },
      ...workspace.projects.map((p): AssessmentScope => ({
        kind: 'project',
        workspaceId: workspace.id,
        projectId: p.id
      }))
    ]
    const run = await createAssessmentEngine(definitions, implementations, validators).run({
      workspace,
      scopes
    })
    return { ...discovery, run, notes: notes(data, workspace) }
  }
}

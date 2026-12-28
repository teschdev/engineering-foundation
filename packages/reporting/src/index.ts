// SPDX-License-Identifier: MPL-2.0
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { Outcome } from '@eft/application'
import type { ReportDocument } from './report.generated.js'
import {
  safeText,
  project,
  human,
  scopeId,
  targetKey,
  complianceCounts,
  hasGlobalLimitations
} from './presentation.js'
import { summary } from './summary.js'
export type { ReportDocument }
export { project, human, safeText }

function requireValid(ok: boolean): asserts ok {
  if (!ok) throw Error('invalid-report')
}
function unique(ids: readonly string[]): Set<string> {
  const values = new Set(ids)
  requireValid(values.size === ids.length)
  return values
}
function links(r: ReportDocument): void {
  if (r.operationStatus === 'completed') requireValid(!hasGlobalLimitations(r.limitations))
  if (!('workspace' in r.result)) return
  const workspace = r.result.workspace
  const projects = unique(workspace.projects.map((p) => p.id))
  for (const p of workspace.projects)
    for (const relationship of p.relationships) requireValid(projects.has(relationship.targetProjectId))
  if (r.command === 'detect') return
  const { resolutions, executions, catalog, summary } = r.result
  const decisions = r.command === 'audit' ? r.result.evaluations : r.result.document.data.evaluations
  const filters = r.command === 'audit' ? r.selection : undefined
  const full = r.selection.presentation === 'full'
  requireValid(full === !(filters?.project || filters?.capability || filters?.layer))
  const capabilities = unique(catalog.map((c) => c.id))
  requireValid(
    capabilities.size > 0 &&
      catalog.every(
        (c) =>
          (!filters?.layer || c.number === filters.layer) &&
          (!filters?.capability || c.id === filters.capability)
      )
  )
  if (filters?.project) requireValid(projects.has(filters.project))
  const targets = unique(resolutions.map(targetKey))
  requireValid(targets.size === catalog.length * (filters?.project ? 1 : projects.size + 1))
  const selected = new Map(resolutions.map((t) => [targetKey(t), t.selected]))
  for (const t of resolutions) {
    requireValid(t.scope.workspaceId === workspace.id && capabilities.has(t.capabilityId))
    if (t.scope.kind !== 'workspace') requireValid(projects.has(scopeId(t.scope)))
    if (filters?.project) requireValid(scopeId(t.scope) === filters.project)
    const ids = unique(t.candidates.map((c) => c.implementationId))
    requireValid(t.selected.every((id) => ids.has(id)))
  }
  for (const d of r.diagnostics) requireValid(targets.has(targetKey(d)))
  if (r.operationStatus === 'completed') {
    requireValid(
      executions.every((item) => item.assessment.status === 'completed') &&
        resolutions.every((item) => !item.reason || item.reason === 'not-applicable')
    )
  }
  const results = unique(executions.map(targetKey))
  const evidence = new Map<string, string>()
  const findings = new Map<string, string>()
  for (const item of executions) {
    const key = targetKey(item)
    requireValid(
      targets.has(key) &&
        targetKey(item.assessment) === key &&
        item.implementationId === item.assessment.implementationId
    )
    requireValid(selected.get(key)?.includes(item.implementationId) === true)
    for (const e of item.evidence) {
      requireValid(!evidence.has(e.id) && targetKey(e) === key)
      requireValid(
        Object.entries(e.payload ?? {}).every(
          ([k, v]) =>
            typeof v === 'boolean' ||
            typeof v === 'number' ||
            (k === 'historicalCheck' && (v === 'pass' || v === 'fail'))
        )
      )
      evidence.set(e.id, key)
    }
    requireValid(item.assessment.evidenceIds.every((id) => evidence.get(id) === key))
    for (const f of item.findings) {
      requireValid(
        !findings.has(f.id) && targetKey(f) === key && f.evidenceIds.every((id) => evidence.get(id) === key)
      )
      findings.set(f.id, key)
    }
  }
  const evaluationIds = unique(decisions.map((d) => d.id))
  unique(decisions.map((d) => targetKey(d.requirement)))
  for (const d of decisions) {
    const key = targetKey(d.requirement)
    requireValid(
      targets.has(key) &&
        d.policy.policyId === r.policy.policyId &&
        d.policy.policyVersion === r.policy.policyVersion
    )
    requireValid(
      d.evidenceIds.every((id) => evidence.get(id) === key) &&
        d.findingIds.every((id) => findings.get(id) === key)
    )
  }
  const actual = {
    targets: targets.size,
    decisions: decisions.length,
    assessments: results.size,
    findings: findings.size,
    diagnostics: r.diagnostics.length
  }
  for (const key of Object.keys(actual) as (keyof typeof actual)[]) {
    const c = summary[key]
    requireValid(
      c.presented === actual[key] && c.available === c.presented + c.omitted && (!full || !c.omitted)
    )
  }
  requireValid(
    summary.withoutAssessment === targets.size - results.size &&
      summary.partialAssessments === executions.filter((e) => e.assessment.status === 'partial').length
  )
  const totals = complianceCounts(decisions)
  for (const k of Object.keys(totals) as (keyof typeof totals)[])
    requireValid(summary.compliance[k] === totals[k])
  if (r.command === 'plan') {
    const { plan, gaps } = r.result.document.data
    requireValid(
      plan.workspaceId === workspace.id &&
        plan.policy.policyId === r.policy.policyId &&
        plan.policy.policyVersion === r.policy.policyVersion
    )
    const requirements = new Map(decisions.map((d) => [d.id, d.requirement]))
    unique(gaps.map((g) => g.id))
    const origins = new Map(gaps.map((g) => [g.id, requirements.get(g.evaluationId)]))
    requireValid(gaps.every((g) => evaluationIds.has(g.evaluationId)))
    const ready = new Map<string, string>()
    for (const a of plan.recommendations) {
      const scope = JSON.stringify([a.scope.workspaceId, a.scope.kind, scopeId(a.scope)])
      unique(a.dependencies)
      unique(a.gapIds)
      const linked = new Set<string>()
      for (const id of a.gapIds) {
        const origin = origins.get(id)
        if (!origin) throw Error('invalid-report')
        requireValid(targetKey(origin) === targetKey({ scope: a.scope, capabilityId: origin.capabilityId }))
        linked.add(origin.capabilityId)
      }
      requireValid(
        !ready.has(a.id) &&
          a.dependencies.every((id) => ready.get(id) === scope) &&
          unique(a.capabilityIds).size === linked.size &&
          a.capabilityIds.every((id) => linked.has(id))
      )
      ready.set(a.id, scope)
    }
  }
}
const reportBytes = 256 * 1024 * 1024
export function bounded(text: string, limit = reportBytes): string {
  let bytes = 1 // final newline
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4
    if (bytes > limit) throw Error('report-limit')
  }
  return text
}
// Count the wire representation before allocating the complete JSON string.
function inspect(value: unknown): void {
  let remaining = 8000000
  let bytes = reportBytes - 1
  function charge(size: number): void {
    bytes -= size
    if (bytes < 0) throw Error('report-limit')
  }
  function string(value: string): void {
    requireValid(value.length <= 1048576)
    safeText(value)
    // Controls are already rejected. Lone surrogates serialize as JSON escapes.
    charge(2 + value.length)
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i)
      if (c === 34 || c === 92) charge(1)
      else if (c >= 0xd800 && c <= 0xdfff) {
        if ((value.codePointAt(i) ?? 0) > 0xffff) {
          charge(2)
          i++
        } else charge(5)
      } else if (c >= 128) charge(c < 2048 ? 1 : 2)
    }
  }
  function visit(v: unknown, depth: number): void {
    requireValid(depth <= 80 && --remaining >= 0)
    if (typeof v === 'string') string(v)
    else if (v && typeof v === 'object') {
      const array = Array.isArray(v)
      const proto: unknown = Object.getPrototypeOf(v)
      requireValid(array ? proto === Array.prototype : proto === Object.prototype || proto === null)
      const keys = Reflect.ownKeys(v)
      const count = keys.length - (array ? 1 : 0)
      requireValid(count <= remaining && (!array || count === v.length))
      charge(2 + Math.max(0, count - 1))
      let index = 0
      for (const key of keys) {
        if (array && key === 'length') continue
        requireValid(typeof key === 'string')
        if (array) requireValid(key === String(index++))
        else {
          requireValid(!['__proto__', 'constructor', 'prototype'].includes(key))
          string(key)
          charge(1)
        }
        const field = Object.getOwnPropertyDescriptor(v, key)
        requireValid(field?.enumerable === true && 'value' in field)
        visit(field.value, depth + 1)
      }
    } else {
      requireValid(v === null || typeof v === 'boolean' || Number.isFinite(v))
      charge(String(v).length)
    }
  }
  visit(value, 0)
}
export function validator(domain: object, schema: object): (value: unknown) => ReportDocument {
  const ajv = new Ajv2020({ strict: true })
  ajv.addSchema(domain)
  const valid = ajv.compile<ReportDocument>(schema)
  return (value: unknown): ReportDocument => {
    inspect(value)
    requireValid(valid(value))
    links(value)
    return value
  }
}
export function render(
  o: Outcome,
  format: 'json' | 'human' | 'summary',
  version: string,
  validate: (value: unknown) => ReportDocument
): string {
  const report = project(o, version)
  validate(report)
  const json = bounded(JSON.stringify(report))
  validate(JSON.parse(json))
  if (format === 'json') return json
  if (format === 'human') return bounded(human(report))
  requireValid(report.command === 'audit')
  return bounded(summary(report as Extract<ReportDocument, { command: 'audit' }>))
}

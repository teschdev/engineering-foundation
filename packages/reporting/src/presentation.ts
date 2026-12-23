// SPDX-License-Identifier: MPL-2.0
import type { Filters, Outcome } from '@eft/application'
import type {
  Workspace,
  PlanningDocument,
  PolicyReference,
  AssessmentScope,
  Evidence,
  PolicyEvaluation,
  Technology,
  TechnologyVersion
} from '@eft/contracts'

export function scopeId(s: AssessmentScope): string {
  if (s.kind === 'workspace') return s.workspaceId
  if (s.kind === 'project') return s.projectId
  throw Error('unsupported-scope')
}
type Target = { scope: AssessmentScope; capabilityId: string }
export function targetKey(t: Target): string {
  return JSON.stringify([t.scope.workspaceId, t.scope.kind, scopeId(t.scope), t.capabilityId])
}
function evidence(e: Evidence): Evidence {
  const { payload, ...data } = e
  // Only include scalar observations. No target text, expressions or configuration objects.
  const facts: Record<string, boolean | number | string> = {}
  for (const [key, value] of Object.entries(payload ?? {})) {
    if (key === 'historicalCheck' && (value === 'pass' || value === 'fail')) facts[key] = value
    if (/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(key) && (typeof value === 'boolean' || typeof value === 'number'))
      facts[key] = value
  }
  return { ...data, payload: facts }
}
function count(
  available: number,
  presented: number
): { available: number; presented: number; omitted: number } {
  return { available, presented, omitted: available - presented }
}
export function complianceCounts(
  items: readonly PolicyEvaluation[]
): Record<PolicyEvaluation['compliance'], number> {
  const totals = { compliant: 0, noncompliant: 0, unknown: 0, 'not-applicable': 0 }
  for (const item of items) totals[item.compliance]++
  return totals
}
type Evaluated = Exclude<Outcome, { command: 'detect' }>
type Run = Evaluated['audit']['run']
type Counts = ReturnType<typeof count>
interface Envelope {
  schemaVersion: string
  toolVersion: string
  target: { root: string }
  limitations: readonly string[]
  operationStatus: string
  selection: Filters & { execution: string; presentation: string }
  diagnostics: Run['diagnostics']
}
interface Observations {
  workspace: Workspace
  catalog: readonly (Evaluated['catalog'][number] & { number: number })[]
  resolutions: Run['resolutions']
  executions: readonly (Omit<Run['results'][number], 'result'> & Run['results'][number]['result'])[]
  summary: {
    assessments: Counts
    decisions: Counts
    findings: Counts
    diagnostics: Counts
    targets: Counts
    partialAssessments: number
    withoutAssessment: number
    compliance: ReturnType<typeof complianceCounts>
  }
}
export type Report = Envelope &
  (
    | { command: 'detect'; result: { workspace?: Workspace; recognition: string } }
    | {
        command: 'audit'
        policy: PolicyReference
        result: Observations & { evaluations: readonly PolicyEvaluation[] }
      }
    | { command: 'plan'; policy: PolicyReference; result: Observations & { document: PlanningDocument } }
  )
function sorted<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
}
export function hasGlobalLimitations(limitations: readonly string[]): boolean {
  return limitations.some((code) => code !== 'unrecognized-workspace')
}

export function project(o: Outcome, toolVersion: string): Report {
  const { workspace: source, limitations } = o.command === 'detect' ? o.discovery : o.audit
  const workspace = source ? { ...source, projects: sorted(source.projects, (p) => p.id) } : undefined
  const incomplete = hasGlobalLimitations(limitations)
  const base = {
    schemaVersion: '1.0.0',
    toolVersion,
    target: { root: '.' },
    limitations,
    selection: { execution: 'full', presentation: 'full' },
    operationStatus: incomplete ? 'partial' : 'completed'
  }
  if (o.command === 'detect')
    return {
      ...base,
      command: o.command,
      diagnostics: [],
      result: workspace
        ? { recognition: 'recognized', workspace }
        : { recognition: incomplete ? 'inconclusive' : 'unrecognized' }
    }
  if (!workspace) throw Error('missing-workspace')
  const { run } = o.audit
  const { layer, project: projectId, capability } = o.filters
  const catalog = o.catalog
    .map(({ id, name, layer, number }) => ({ id, name, layer, number }))
    .filter((c) => (!layer || c.number === layer) && (!capability || c.id === capability))
  const matches = (t: Target): boolean =>
    catalog.some((c) => c.id === t.capabilityId) && (!projectId || scopeId(t.scope) === projectId)
  const executions = sorted(run.results.filter(matches), targetKey).map(
    ({ result, findings, implementationId, scope, capabilityId }) => ({
      implementationId,
      scope,
      capabilityId,
      assessment: { ...result.assessment, evidenceIds: [...result.assessment.evidenceIds].sort() },
      evidence: sorted(result.evidence, (e) => e.id).map(evidence),
      findings: sorted(findings, (f) => f.id)
    })
  )
  const decisions = o.command === 'audit' ? o.evaluations : o.document.data.evaluations
  const evaluations = sorted(
    decisions.filter((e) => matches(e.requirement)),
    (e) => e.id
  )
  const resolutions = sorted(run.resolutions.filter(matches), targetKey)
  const completed = new Set(executions.map(targetKey))
  const diagnostics = run.diagnostics.filter(matches)
  const partial = Object.keys(o.filters).length > 0
  const common = {
    ...base,
    policy: o.policy,
    diagnostics,
    operationStatus:
      incomplete ||
      run.results.some((r) => r.result.assessment.status !== 'completed') ||
      run.resolutions.some((r) => r.reason && r.reason !== 'not-applicable')
        ? 'partial'
        : 'completed',
    selection: { execution: 'full', presentation: partial ? 'partial' : 'full', ...o.filters }
  }
  const result = {
    workspace,
    catalog,
    executions,
    resolutions,
    summary: {
      assessments: count(run.results.length, executions.length),
      decisions: count(decisions.length, evaluations.length),
      findings: count(
        run.results.reduce((n, r) => n + r.findings.length, 0),
        executions.reduce((n, r) => n + r.findings.length, 0)
      ),
      diagnostics: count(run.diagnostics.length, diagnostics.length),
      targets: count(run.resolutions.length, resolutions.length),
      partialAssessments: executions.filter((e) => e.assessment.status === 'partial').length,
      withoutAssessment: resolutions.filter((r) => !completed.has(targetKey(r))).length,
      compliance: complianceCounts(evaluations)
    }
  }
  return o.command === 'audit'
    ? { ...common, command: o.command, result: { ...result, evaluations } }
    : { ...common, command: o.command, result: { ...result, document: o.document } }
}

// Reject unsafe identities as a unit so links never point at redacted IDs.
export function safeText(value: string): string {
  if (
    /(?:^|[\s"'(=])(?:[a-z]:[\\/]|\\\\|\/(?!\/)[^/\s]+\/)/i.test(value) ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) ||
    /(?:[a-z]{1,16}:\/\/[^\s/]*@|gh[pousr]_[\w-]{12,}|github_pat_|AKIA[A-Z0-9]{16}|npm_[a-z0-9]{20,}|(?:token|password|secret|api[_-]?key)\s*[=:]|bearer\s+\S+)/i.test(
      value
    ) ||
    /^(?:\/|[a-z]:[\\/]|\\\\)/i.test(value)
  )
    throw Error('unsafe-report')
  return value
}
function version(v: TechnologyVersion): string {
  return v.state === 'known' ? v.value + ' from ' + v.source : 'unknown'
}
function technologies(items: readonly Technology[]): string[] {
  return items.length
    ? items.map(
        (t) =>
          '  ' +
          t.name +
          ' (' +
          t.source +
          ') declared ' +
          version(t.declaredVersion) +
          ', resolved ' +
          version(t.resolvedVersion) +
          ', installed ' +
          version(t.installedVersion)
      )
    : ['  No technology identified.']
}
export function human(r: Report): string {
  const lines = [
    'Engineering Foundation ' + r.toolVersion + ' — ' + r.command,
    'Target: . | Passive | ' + r.operationStatus,
    'Presentation: ' + r.selection.presentation + ' | Execution: full',
    'Limitations: ' + (r.limitations.join(', ') || 'none reported')
  ]
  const workspace = r.result.workspace
  if (r.command === 'detect') lines.push('Recognition: ' + r.result.recognition)
  if (workspace) {
    lines.push('Workspace: ' + workspace.id, ...technologies(workspace.technologies))
    for (const p of workspace.projects)
      if (!('project' in r.selection) || !r.selection.project || r.selection.project === p.id)
        lines.push('Project: ' + p.id + ' (' + p.name + ', ' + p.kind + ')', ...technologies(p.technologies))
  }
  if (r.command !== 'detect') {
    const { summary, catalog, executions, resolutions } = r.result
    const decisions = r.command === 'audit' ? r.result.evaluations : r.result.document.data.evaluations
    lines.push(
      'Policy: ' + r.policy.policyId + '@' + r.policy.policyVersion,
      'No active checks performed. Configuration does not establish execution or enforcement.',
      'No overall compliance conclusion. Unknown means insufficient evidence.'
    )
    if (r.selection.presentation === 'partial') lines.push('Filters: ' + JSON.stringify(r.selection))
    for (const key of ['targets', 'assessments', 'decisions', 'findings', 'diagnostics'] as const) {
      const c = summary[key]
      lines.push(key + ': ' + c.presented + ' / ' + c.available + ' shown, ' + c.omitted + ' omitted')
    }
    lines.push(
      'Partial assessments: ' + summary.partialAssessments + ' / ' + executions.length,
      'Targets without assessment: ' + summary.withoutAssessment + ' / ' + resolutions.length
    )
    for (const [state, n] of Object.entries(summary.compliance))
      lines.push('  ' + state + ': ' + n + ' / ' + decisions.length + ' decisions')
    const references = new Map<string, string>()
    let evidenceNumber = 0
    for (const e of executions) for (const fact of e.evidence) references.set(fact.id, 'E' + ++evidenceNumber)
    let previous = 0
    for (const c of catalog) {
      if (c.number !== previous) lines.push('', 'Layer ' + c.number + ' — ' + c.layer)
      previous = c.number
      lines.push(c.name + ' [' + c.id + ']')
      for (const t of resolutions.filter((v) => v.capabilityId === c.id)) {
        const match = (v: Target): boolean => targetKey(t) === targetKey(v)
        lines.push('  ' + scopeId(t.scope) + ' — ' + (t.reason ?? t.selected.join(', ')))
        for (const { assessment: a, evidence, findings } of executions.filter(match)) {
          lines.push(
            '    Applicability: ' +
              a.applicability +
              ' | Availability: ' +
              a.availability +
              ' | Assurance: ' +
              a.assurance,
            '    Control health: ' + a.controlHealth + ' | Execution outcome: ' + a.executionOutcome,
            '    Policy compliance (observation): ' + a.policyCompliance + ' | Assessment status: ' + a.status
          )
          for (const e of evidence)
            lines.push(
              '    Evidence ' +
                references.get(e.id) +
                ': ' +
                e.description +
                ' at ' +
                e.source +
                (e.location ? ' (' + e.location + ')' : '') +
                (Object.keys(e.payload ?? {}).length ? ' ' + JSON.stringify(e.payload) : '') +
                (e.observedAt ? ' observed ' + e.observedAt + ' (historical only)' : '')
            )
          for (const f of findings) {
            const labels = f.evidenceIds.map((id): string => {
              const label = references.get(id)
              if (!label) throw Error('orphan-evidence')
              return label
            })
            lines.push('    Finding: ' + f.code + ' [' + f.severity + '] ' + f.id +
              ' | Evidence: ' + (labels.join(', ') || 'none linked'))
          }
          if (a.limitations.length) lines.push('    Limitations: ' + a.limitations.join(', '))
        }
        for (const e of decisions.filter((d) => match(d.requirement)))
          lines.push(
            '    Policy decision: ' + e.compliance + ' (' + e.reasons.join(', ') + ')',
            '    Requirement: ' +
              e.requirement.id +
              ' | ' +
              e.requirement.requirement +
              ' | ' +
              e.requirement.expectedAssurance,
            '    Limitations: ' + (e.limitations.join(', ') || 'none reported')
          )
      }
    }
    for (const d of r.diagnostics)
      lines.push('Diagnostic: ' + scopeId(d.scope) + ' ' + d.capabilityId + ' ' + d.code)
    if (r.command === 'plan') {
      const { gaps, plan } = r.result.document.data
      const numbers = new Map(gaps.map((g, i) => [g.id, 'G' + (i + 1)]))
      const byEvaluation = new Map(decisions.map((d) => [d.id, d]))
      lines.push('', 'Gaps: ' + gaps.length)
      for (const g of gaps) {
        const decision = byEvaluation.get(g.evaluationId)
        if (!decision) throw Error('orphan-gap')
        lines.push(
          numbers.get(g.id) + ' [' + g.category + '] ' + g.reason + ' for ' + decision.requirement.id,
          '  Evidence: ' + (decision.evidenceIds.map((id) => references.get(id)).join(', ') || 'none linked')
        )
      }
      lines.push('Recommendations (not applied): ' + plan.recommendations.length)
      for (const [i, a] of plan.recommendations.entries())
        lines.push(
          '',
          'R' + (i + 1),
          '  ' + a.priority + ' — ' + a.action + ' — ' + scopeId(a.scope) + ' ' + a.capabilityIds.join(', '),
          '  ' + a.guidance,
          '  Reason: ' + a.justification + ' (' + a.priorityReason + ')',
          '  Gaps: ' + a.gapIds.map((id) => numbers.get(id)).join(', '),
          '  Dependencies: ' + (a.dependencies.join(', ') || 'none'),
          '  Validate: ' + a.validation,
          '  Limitations: ' + (a.limitations.join(', ') || 'none reported')
        )
      lines.push('', 'Reference index (full identifiers)', 'Plan: ' + plan.id)
      for (const [i, a] of plan.recommendations.entries()) lines.push('R' + (i + 1) + ' ' + a.id)
    }
  }
  return lines.map(safeText).join('\n')
}

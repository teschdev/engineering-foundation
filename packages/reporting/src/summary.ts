// SPDX-License-Identifier: MPL-2.0
import type { ReportDocument } from './report.generated.js'

type Audit = Extract<ReportDocument, { command: 'audit' }>
type State = 'Gap' | 'Has' | 'Unknown'
interface Item {
  readonly state: State
  readonly files: Set<string>
  readonly off: Set<string>
}

const titles = ['Code and architecture', 'Lint, types and tests', 'Verification', 'Documentation']
const rank: Record<State, number> = { Unknown: 0, Has: 1, Gap: 2 }
const shownFiles = 2

type Scope = Audit['result']['resolutions'][number]['scope']
const idOf = (scope: Scope): string => (scope.kind === 'project' ? scope.projectId : '')

/** What is known about each capability in one scope. Capabilities that do not apply are left out. */
function collect(report: Audit, scope: string): Map<string, Item> {
  const items = new Map<string, Item>()
  for (const { requirement, compliance } of report.result.evaluations) {
    if (idOf(requirement.scope as Scope) !== scope || compliance === 'not-applicable') continue
    const executions = report.result.executions.filter(
      (e) => e.capabilityId === requirement.capabilityId && idOf(e.scope) === scope
    )
    const present = executions.some((e) => e.assessment.availability === 'present')
    const state =
      compliance === 'noncompliant' ? 'Gap' : present || compliance === 'compliant' ? 'Has' : 'Unknown'
    const evidence = state === 'Unknown' ? [] : executions.flatMap((e) => e.evidence)
    items.set(requirement.capabilityId, {
      state,
      files: new Set(evidence.map((e) => e.source.split('#')[0]!)),
      // A strict member switched off under a group that is otherwise on.
      off: new Set(
        evidence
          .filter(
            (e) => e.payload?.['value'] === false && /^compilerOptions\.strict|\.no/u.test(e.location ?? '')
          )
          .map((e) => e.location!.split('.').at(-1)!)
      )
    })
  }
  return items
}

function merge(into: Map<string, Item>, from: Map<string, Item>): void {
  for (const [id, item] of from) {
    const known = into.get(id)
    if (!known) into.set(id, item)
    else
      into.set(id, {
        state: rank[item.state] > rank[known.state] ? item.state : known.state,
        files: new Set([...known.files, ...item.files]),
        off: new Set([...known.off, ...item.off])
      })
  }
}

function section(report: Audit, title: string, items: Map<string, Item>): string[] {
  const lines = ['', title]
  for (const [index, name] of titles.entries()) {
    const entries = report.result.catalog.filter((c) => c.number === index + 1 && items.has(c.id))
    if (!entries.length) continue
    lines.push(`${index + 1}. ${name}`)
    for (const entry of entries) {
      const { state, files, off } = items.get(entry.id)!
      if (state === 'Unknown') continue
      const listed = [...files].sort()
      const rest = listed.length - shownFiles
      const where = listed.length
        ? ` (${listed.slice(0, shownFiles).join(', ')}${rest > 0 ? `, +${rest}` : ''})`
        : ''
      const exception = off.size ? `; off: ${[...off].sort().join(', ')}` : ''
      lines.push(`   ${state.padEnd(8)} ${entry.name}${where}${exception}`)
    }
    const unknown = entries.filter((e) => items.get(e.id)!.state === 'Unknown')
    if (unknown.length) lines.push(`   Unknown  ${unknown.map((e) => e.name).join(', ')}`)
  }
  return lines
}

/** One page over an audit already validated. It adds no observation of its own. */
export function summary(report: Audit): string {
  const { projects } = report.result.workspace
  const own = new Map(projects.map((p) => [p.id as string, collect(report, p.id)]))
  // A nested folder with nothing found, such as a generated native shell, gets one line only.
  const assessed = projects.filter(
    (p) => p.relativePath === '.' || [...own.get(p.id)!.values()].some((i) => i.state !== 'Unknown')
  )
  const others = projects.filter((p) => !assessed.includes(p))
  const workspace = collect(report, '')
  const lines = [
    'Engineering Foundation — maturity report',
    'Read only, nothing was run. "Has" means it is declared, not that it works.',
    '"Unknown" means reading the files was not enough to tell.'
  ]
  const only = assessed.length === 1 && assessed[0]!.relativePath === '.' ? assessed[0]! : undefined
  if (only) {
    merge(own.get(only.id)!, workspace)
    lines.push(...section(report, only.name, own.get(only.id)!))
  } else {
    if (workspace.size) lines.push(...section(report, 'Workspace', workspace))
    for (const p of assessed) lines.push(...section(report, `${p.name} (${p.relativePath})`, own.get(p.id)!))
  }
  if (others.length)
    lines.push('', `Also detected, nothing found: ${others.map((p) => p.relativePath).join(', ')}`)
  lines.push('', 'Details and evidence: engineering-foundation audit')
  return lines.join('\n')
}

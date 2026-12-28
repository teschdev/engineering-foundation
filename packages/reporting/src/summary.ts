// SPDX-License-Identifier: MPL-2.0
import type { ReportDocument } from './report.generated.js'

type Audit = Extract<ReportDocument, { command: 'audit' }>
type State = 'Gap' | 'Has' | 'Found' | 'Unknown'
interface Item {
  readonly state: State
  readonly files: Set<string>
  readonly off: Set<string>
}

const titles = ['Code and architecture', 'Lint, types and tests', 'Verification', 'Documentation']
const rank: Record<State, number> = { Unknown: 0, Found: 1, Has: 2, Gap: 3 }
const shownFiles = 2
const shownProjects = 6
// A catalog name that describes the problem reads backwards after "Has".
const satisfied: Record<string, string> = { 'architecture.circular-dependencies': 'No circular dependencies' }

type Scope = Audit['result']['resolutions'][number]['scope']
const idOf = (scope: Scope): string => (scope.kind === 'project' ? scope.projectId : '')

/** What is known about each capability in one scope. Capabilities that do not apply are left out. */
function collect(report: Audit, scope: string): Map<string, Item> {
  const { evaluations, executions } = report.result
  const here = executions.filter((e) => idOf(e.scope) === scope)
  const decided = new Map(
    evaluations
      .filter((e) => idOf(e.requirement.scope as Scope) === scope)
      .map((e) => [e.requirement.capabilityId as string, e.compliance])
  )
  const items = new Map<string, Item>()
  // The root of a monorepo is observed without being decided on, so both lists are walked.
  for (const id of new Set([...decided.keys(), ...here.map((e) => e.capabilityId as string)])) {
    const compliance = decided.get(id)
    const own = here.filter((e) => e.capabilityId === id)
    if (compliance === 'not-applicable') continue
    if (!compliance && own.every((e) => e.assessment.applicability === 'not-applicable')) continue
    const present = own.some((e) => e.assessment.availability === 'present')
    const state: State =
      compliance === 'noncompliant'
        ? 'Gap'
        : compliance === 'compliant'
          ? 'Has'
          : present
            ? 'Found'
            : 'Unknown'
    const evidence = own.flatMap((e) => e.evidence)
    const off = evidence.filter(
      (e) => e.payload?.['value'] === false && /CompilerOptions\.|^compilerOptions\./iu.test(e.location ?? '')
    )
    // A gap names only what shows it.
    const cited = new Set<string>(own.flatMap((e) => e.findings.flatMap((f) => f.evidenceIds)))
    const shown =
      state === 'Unknown'
        ? []
        : state !== 'Gap'
          ? evidence
          : cited.size
            ? evidence.filter((e) => cited.has(e.id))
            : off
    items.set(id, {
      state,
      files: new Set(shown.map((e) => e.source.split('#')[0]!).filter((file) => file !== '.')),
      off: new Set(state === 'Gap' ? [] : off.map((e) => e.location!.split('.').at(-1)!))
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
      const label = state === 'Has' ? (satisfied[entry.id] ?? entry.name) : entry.name
      lines.push(`   ${state.padEnd(8)} ${label}${where}${exception}`)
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
  // Listing that a folder was searched for documents is not something found in it.
  const observed = (id: string): boolean =>
    [...own.get(id)!.values()].some((i) => i.state !== 'Unknown') ||
    report.result.executions.some(
      (e) => idOf(e.scope) === id && e.evidence.some((x) => x.description !== 'recognized-document-inventory')
    )
  // A nested folder with nothing observed, such as a generated native shell, gets one line only.
  const assessed = projects.filter((p) => p.relativePath === '.' || observed(p.id))
  const others = projects.filter((p) => !assessed.includes(p))
  const workspace = collect(report, '')
  const lines = [
    'Engineering Foundation — maturity report',
    'Read only, nothing was run. "Has" meets the policy on what is declared, not on what runs.',
    '"Found" is declared but could not be judged. "Unknown" means reading was not enough.'
  ]
  if (report.limitations.length)
    lines.push(`Not everything was read (${report.limitations.join(', ')}). Something may be missing.`)
  const only = assessed.length === 1 && assessed[0]!.relativePath === '.' ? assessed[0]! : undefined
  if (only) {
    merge(own.get(only.id)!, workspace)
    lines.push(...section(report, only.name, own.get(only.id)!))
  } else {
    if (workspace.size) lines.push(...section(report, 'Workspace', workspace))
    // Projects with a gap come first, so that the limit never hides one behind a clean one.
    const gaps = (id: string): number => [...own.get(id)!.values()].filter((i) => i.state === 'Gap').length
    const ordered = [...assessed].sort((a, b) => gaps(b.id) - gaps(a.id))
    for (const p of ordered.slice(0, shownProjects))
      lines.push(...section(report, `${p.name} (${p.relativePath})`, own.get(p.id)!))
    const hidden = ordered.slice(shownProjects)
    if (hidden.length)
      lines.push(
        '',
        `${hidden.length} more project(s) not shown, ${hidden.filter((p) => gaps(p.id)).length} with gaps.`
      )
  }
  if (others.length)
    lines.push(
      '',
      `Also detected, nothing observed: ${others
        .slice(0, shownProjects)
        .map((p) => p.relativePath)
        .join(', ')}${others.length > shownProjects ? `, +${others.length - shownProjects}` : ''}`
    )
  lines.push('', 'Details and evidence: engineering-foundation audit')
  return lines.join('\n')
}

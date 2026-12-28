// SPDX-License-Identifier: MPL-2.0
import type { Outcome } from '@eft/application'
import type { ReportDocument } from './report.generated.js'
import { safeText } from './presentation.js'

type Audit = Extract<ReportDocument, { command: 'audit' }>
type Note = NonNullable<Extract<Outcome, { command: 'audit' }>['notes']>[number]
type State = 'Gap' | 'Has' | 'Found' | 'Unknown'
interface Item {
  readonly state: State
  readonly files: Set<string>
  readonly off: Set<string>
  readonly risks: Set<string>
}

const titles = ['Code and architecture', 'Lint, types and tests', 'Verification', 'Documentation']
const rank: Record<State, number> = { Unknown: 0, Found: 1, Has: 2, Gap: 3 }
const shownFiles = 2
// A page: what does not fit is counted instead of listed.
const pageLines = 60
const shownNames = 4
const shownNotes = 3
// Examples and fixtures are written to show or to test something; they are not the project.
const aside = /(^|\/)(__fixtures__|fixtures?|examples?|demos?)\//u
// What the Community policy requires: a gap is shown by these, not by any other disabled flag.
const required = /\.(strictNullChecks|noImplicitAny|strictTemplates)$/u
// Every flag the policy asks of a capability; fewer of them do not meet it.
const flags: Record<string, readonly string[]> = {
  'quality.type-safety': ['strictNullChecks', 'noImplicitAny'],
  'angular.template-type-safety': ['strictTemplates']
}
// A catalog name that describes the problem reads backwards after "Has".
const satisfied: Record<string, string> = { 'architecture.circular-dependencies': 'No circular dependencies' }

type Scope = Audit['result']['resolutions'][number]['scope']
const idOf = (scope: Scope): string => (scope.kind === 'project' ? scope.projectId : '')
type Execution = Audit['result']['executions'][number]
type Finding = Execution['findings'][number]
type Evidence = Execution['evidence'][number]

/**
 * The workspace is observed over the whole tree. What lies only in member projects is reported there,
 * so this keeps the files and risks that the members do not already account for.
 */
function ownOfWorkspace(
  report: Audit,
  id: string,
  evidence: readonly Evidence[],
  risks: readonly Finding[]
): { evidence: readonly Evidence[]; risks: readonly Finding[] } {
  const members = report.result.workspace.projects
    .filter((p) => p.relativePath !== '.')
    .map((p) => p.relativePath + '/')
  if (!members.length) return { evidence, risks }
  const inMember = (e: Evidence): boolean => members.some((prefix) => e.source.startsWith(prefix))
  const elsewhere = report.result.executions
    .filter((e) => idOf(e.scope) !== '' && e.capabilityId === id)
    .flatMap((e) => e.findings)
  const count = (list: readonly Finding[], code: string): number => list.filter((f) => f.code === code).length
  return {
    evidence: evidence.filter((e) => e.source !== '.' && !inMember(e)),
    risks: risks.filter((risk) => {
      const files = evidence.filter((e) => e.source !== '.' && risk.evidenceIds.includes(e.id))
      if (files.length) return !files.every(inMember)
      // A cycle cites no file: it is the workspace's own only if members do not add up to it.
      return count(risks, risk.code) > count(elsewhere, risk.code)
    })
  }
}

const isOff = (e: Evidence): boolean =>
  e.payload?.['value'] === false && /compilerOptions\./iu.test(e.location ?? '')

/** Drops what was seen only in examples and fixtures. */
function withoutAside(
  observed: readonly Evidence[],
  from: { evidence: readonly Evidence[]; risks: readonly Finding[] }
): { evidence: readonly Evidence[]; risks: readonly Finding[] } {
  return {
    evidence: from.evidence.filter((e) => !aside.test(e.source)),
    risks: from.risks.filter((risk) => {
      const files = observed.filter((e) => e.source !== '.' && risk.evidenceIds.includes(e.id))
      return !files.length || !files.every((e) => aside.test(e.source))
    })
  }
}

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
    const all = own.flatMap((e) => e.findings.filter((f) => f.category === 'risk'))
    const observed = own.flatMap((e) => e.evidence)
    const scoped = scope ? { evidence: observed, risks: all } : ownOfWorkspace(report, id, observed, all)
    const kept = withoutAside(observed, scoped)
    // A lint configuration is there to be seen, also when its rules cannot be judged.
    const configured = kept.evidence.some(
      (e) =>
        e.description === 'lint-rules' ||
        (id === 'quality.lint' && e.description === 'executable-configuration')
    )
    const present =
      configured ||
      (own.some((e) => e.assessment.availability === 'present') &&
        (!observed.length || kept.evidence.length > 0))
    const found = kept.risks
    // A cycle is a gap wherever it was seen, also where no policy was evaluated, as at a monorepo root.
    const cycle = found.some((f) => f.code === 'dependency-cycle')
    // What the policy decided holds only if something outside the examples shows it. This looks at all
    // the evidence: what a member shows counts for the workspace, what only an example shows does not.
    const files = observed.filter((e) => e.source !== '.')
    const decidedByAside = files.length > 0 && files.every((e) => aside.test(e.source))
    const offOnlyAside =
      observed.some((e) => isOff(e) && required.test(e.location ?? '') && aside.test(e.source)) &&
      !kept.evidence.some((e) => isOff(e) && required.test(e.location ?? ''))
    const metOutside =
      offOnlyAside &&
      (flags[id] ?? []).every((flag) =>
        kept.evidence.some((e) => e.payload?.['value'] === true && e.location?.endsWith('.' + flag))
      )
    const state: State =
      (compliance === 'noncompliant' && !decidedByAside && !offOnlyAside) || cycle
        ? 'Gap'
        : (compliance === 'compliant' && !decidedByAside) || metOutside
          ? 'Has'
          : present || found.length
            ? 'Found'
            : 'Unknown'
    const evidence = kept.evidence
    const off = evidence.filter(isOff)
    // A gap names only what shows it.
    const cited = new Set<string>(own.flatMap((e) => e.findings.flatMap((f) => f.evidenceIds)))
    const shown =
      state === 'Unknown'
        ? []
        : state !== 'Gap'
          ? evidence
          : cited.size
            ? evidence.filter((e) => cited.has(e.id))
            : off.filter((e) => required.test(e.location ?? ''))
    items.set(id, {
      state,
      files: new Set(shown.map((e) => e.source.split('#')[0]!).filter((file) => file !== '.')),
      off: new Set(state === 'Gap' ? [] : off.map((e) => e.location!.split('.').at(-1)!)),
      risks: new Set(found.map((f) => f.code).filter((code) => code !== 'dependency-cycle'))
    })
  }
  return items
}

function merge(into: Map<string, Item>, from: Map<string, Item>): void {
  for (const [id, item] of from) {
    const known = into.get(id)
    if (!known) into.set(id, item)
    else {
      const [high, low] = rank[item.state] > rank[known.state] ? [item, known] : [known, item]
      // Only the side that decided the state names its files; a weaker one would blur them.
      const equal = rank[high.state] === rank[low.state]
      into.set(id, {
        state: high.state,
        files: new Set([...high.files, ...(equal ? low.files : [])]),
        off: new Set([...high.off, ...(equal ? low.off : [])]),
        risks: new Set([...high.risks, ...low.risks])
      })
    }
  }
}

/** The first files of a list, and how many more there are. */
/** The first names of a list, and how many more there are. */
function list(names: readonly string[]): string {
  const rest = names.length - shownNames
  return names.slice(0, shownNames).map(safeText).join(', ') + (rest > 0 ? `, +${rest}` : '')
}
function cite(files: Iterable<string>): string {
  const listed = [...files].sort()
  const rest = listed.length - shownFiles
  if (!listed.length) return ''
  return `${listed.slice(0, shownFiles).map(safeText).join(', ')}${rest > 0 ? `, +${rest}` : ''}`
}
const line = (state: string, text: string): string => `   ${state.padEnd(10)}${text}`
function noted(note: Note): string {
  const where = cite(note.files)
  return line(
    note.state,
    `${safeText(note.text)} (${note.state === 'Not found' ? 'looked in: ' : ''}${where})`
  )
}

/** `brief` leaves out what is unknown and the layer names, for one of many projects. */
function section(
  report: Audit,
  title: string,
  items: Map<string, Item>,
  notes: readonly Note[],
  brief = false
): string[] {
  const lines = ['', title]
  for (const [index, name] of titles.entries()) {
    const entries = report.result.catalog.filter((c) => c.number === index + 1 && items.has(c.id))
    if (!entries.length) continue
    if (!brief) lines.push(`${index + 1}. ${name}`)
    const here = notes.filter((n) => n.layer === index + 1)
    const broken = here.filter((n) => n.state === 'Broken')
    lines.push(...broken.slice(0, shownNotes).map(noted))
    if (broken.length > shownNotes) lines.push(line('Broken', `${broken.length - shownNotes} more script(s)`))
    for (const entry of entries) {
      const { state, files, off, risks } = items.get(entry.id)!
      if (state === 'Unknown') continue
      const listed = cite(files)
      const exception =
        (off.size ? `; off: ${list([...off].sort())}` : '') +
        (risks.size ? `; risk: ${[...risks].sort().join(', ')}` : '')
      const label = state === 'Has' ? (satisfied[entry.id] ?? entry.name) : entry.name
      lines.push(line(state, `${label}${listed ? ` (${listed})` : ''}${exception}`))
    }
    lines.push(...here.filter((n) => n.state === 'Not found').map(noted))
    // What a note already speaks about is not also listed as unknown.
    const unknown = entries.filter(
      (e) => items.get(e.id)!.state === 'Unknown' && !here.some((n) => n.capability === e.id)
    )
    if (unknown.length && !brief) lines.push(line('Unknown', unknown.map((e) => e.name).join(', ')))
  }
  return lines
}

type Step = Note['step']
const shownSteps = 3
// What to do about a gap of the policy. The files are the ones that show it.
const remedies: Record<string, (files: string) => Step> = {
  'angular.compatibility': () => ({
    rank: 0,
    title: 'Align the Angular versions',
    why: 'the declared versions are not supported together',
    how: 'see which package disagrees with "engineering-foundation audit", then follow the Angular version guide'
  }),
  'quality.type-safety': (files) => ({
    rank: 2,
    title: 'Turn on strict type checks',
    why: 'the compiler lets null and untyped values through',
    how: `set strictNullChecks and noImplicitAny to true in ${files || 'tsconfig.json'}, then fix what it reports`
  }),
  'angular.template-type-safety': (files) => ({
    rank: 2,
    title: 'Turn on strict template checks',
    why: 'a type error in a template only shows at run time',
    how: `set angularCompilerOptions.strictTemplates to true in ${files || 'tsconfig.json'}`
  }),
  'architecture.circular-dependencies': () => ({
    rank: 2,
    title: 'Break the import cycle',
    why: 'modules that need each other cannot be changed or tested apart',
    how: 'find the files with "engineering-foundation audit" and move what they share to a third module'
  })
}
const remedy = (name: string, layer: number): Step => ({
  rank: layer === 4 ? 5 : 4,
  title: `Close the gap in ${name}`,
  why: 'it does not meet the policy',
  how: 'read the evidence with "engineering-foundation audit"'
})

/** At most three steps, taken only from what was found broken, absent or below the policy. */
function nextSteps(
  report: Audit,
  scopes: readonly { where: string; items: Map<string, Item>; notes: readonly Note[] }[]
): string[] {
  const steps = new Map<string, Step & { where: string }>()
  // One step per thing to do: two scripts that miss the same tool are one installation.
  const add = (key: string, step: Step, where: string): void => {
    if (!steps.has(key)) steps.set(key, { ...step, where })
  }
  for (const { where, items, notes } of scopes) {
    for (const note of notes) add(`${where} ${note.step.title}`, note.step, where)
    for (const entry of report.result.catalog) {
      const item = items.get(entry.id)
      // The missing threshold is the step for coverage. Any other note asks for something else.
      const covered = entry.id === 'quality.test-coverage' && notes.some((n) => n.capability === entry.id)
      if (item?.state !== 'Gap' || covered) continue
      const step = remedies[entry.id]?.(cite(item.files)) ?? remedy(entry.name, entry.number)
      add(`${where} ${entry.id}`, step, where)
    }
  }
  const ordered = [...steps.values()].sort((a, b) => a.rank - b.rank)
  const lines = ['', 'Next steps']
  if (!ordered.length) return [...lines, 'None: nothing was found broken, missing or below the policy.']
  for (const [index, step] of ordered.slice(0, shownSteps).entries())
    lines.push(
      `${index + 1}. ${safeText(step.title)}${step.where ? ` in ${safeText(step.where)}` : ''}`,
      `   Why: ${safeText(step.why)}.`,
      `   How: ${safeText(step.how)}.`
    )
  const left = ordered.length - shownSteps
  if (left > 0) lines.push(`   (+${left} more after these)`)
  return lines
}

/** Whether the audit saw a document, or could not finish looking for it. */
function seen(report: Audit, capability: string): boolean {
  return report.result.executions.some(
    (e) =>
      e.capabilityId === capability &&
      (e.evidence.some((x) => x.description !== 'recognized-document-inventory' && !aside.test(x.source)) ||
        e.assessment.limitations.includes('document-line-limit'))
  )
}

/** One page over an audit already validated. It adds no observation of its own. */
export function summary(report: Audit, found: readonly Note[] = []): string {
  const notes = found.filter((n) => n.layer !== 4 || !seen(report, n.capability))
  const all = report.result.workspace.projects
  const projects = all.filter((p) => !aside.test(p.relativePath + '/'))
  const own = new Map(projects.map((p) => [p.id as string, collect(report, p.id)]))
  const known = (id: string): boolean => [...own.get(id)!.values()].some((i) => i.state !== 'Unknown')
  // Listing that a folder was searched for documents is not something found in it.
  const observed = (id: string): boolean =>
    report.result.executions.some(
      (e) => idOf(e.scope) === id && e.evidence.some((x) => x.description !== 'recognized-document-inventory')
    )
  // A project gets a section when something could be said about it; the rest are named in one line.
  const assessed = projects.filter(
    (p) => p.relativePath === '.' || known(p.id) || notes.some((n) => n.project === p.relativePath)
  )
  const unjudged = projects.filter((p) => !assessed.includes(p) && observed(p.id))
  // Notes about the root belong to the workspace section when the root is not a project of its own.
  const root = projects.some((p) => p.relativePath === '.')
  const at = (path: string): Note[] => notes.filter((n) => n.project === path)
  const shared = [...at(''), ...(root ? [] : at('.'))]
  const others = projects.filter((p) => !assessed.includes(p) && !unjudged.includes(p))
  const workspace = collect(report, '')
  const lines = [
    'Engineering Foundation — maturity report',
    'Read only, nothing was run. "Has" meets the policy on what is declared, not on what runs.',
    '"Found" is declared but could not be judged. "Unknown" means reading was not enough.',
    '"Broken" cannot work as declared. "Not found" was searched only where the line says.'
  ]
  if (report.limitations.length)
    lines.push(`Not everything was read (${report.limitations.join(', ')}). Something may be missing.`)
  const only = assessed.length === 1 && assessed[0]!.relativePath === '.' ? assessed[0]! : undefined
  if (only) merge(own.get(only.id)!, workspace)
  // Projects with a gap come first, so that the page never hides one behind a clean one.
  const gaps = (id: string): number =>
    [...own.get(id)!.values()].filter((i) => i.state === 'Gap').length +
    at(projects.find((p) => p.id === id)!.relativePath).filter((n) => n.state === 'Broken').length
  const ordered = [...assessed].sort((a, b) => gaps(b.id) - gaps(a.id))
  const inProject = ordered.map((p) => ({
    where: p.relativePath === '.' || only ? '' : p.relativePath,
    items: own.get(p.id)!,
    notes: at(p.relativePath)
  }))
  const steps = nextSteps(
    report,
    // With one project the workspace is already merged into it.
    only
      ? [{ where: '', items: own.get(only.id)!, notes: [...shared, ...at('.')] }]
      : [...inProject, { where: '', items: workspace, notes: shared }]
  )
  const named = (title: string, group: typeof projects): string[] =>
    group.length ? ['', `${title}: ${list(group.map((p) => p.relativePath))}`] : []
  const footer = [
    ...named('Could not judge anything in', unjudged),
    ...named('Also detected, nothing observed', others),
    ...(all.length > projects.length
      ? ['', `Examples and fixtures not counted: ${all.length - projects.length}`]
      : []),
    ...steps,
    '',
    'Details and evidence: engineering-foundation audit'
  ]
  if (only) lines.push(...section(report, only.name, own.get(only.id)!, [...shared, ...at('.')]))
  else {
    if (workspace.size) lines.push(...section(report, 'Workspace', workspace, shared))
    let hidden = 0
    let hiddenWithGaps = 0
    for (const p of ordered) {
      const title = `${p.name} (${p.relativePath})`
      const lone = ordered.length === 1
      const block = section(report, title, own.get(p.id)!, at(p.relativePath), !lone)
      // Two lines are kept for the count of what did not fit. After the first miss nothing else is
      // added, so a clean project is never shown in place of one with gaps.
      if (!hidden && lines.length + block.length + footer.length + 2 <= pageLines) lines.push(...block)
      else {
        hidden++
        if (gaps(p.id)) hiddenWithGaps++
      }
    }
    if (hidden) lines.push('', `${hidden} more project(s) not shown, ${hiddenWithGaps} with gaps.`)
  }
  lines.push(...footer)
  return lines.join('\n')
}

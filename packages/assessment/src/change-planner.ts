// SPDX-License-Identifier: MPL-2.0
import type { Project, TechnologyVersion } from '@eft/contracts'
import { relative, record } from '@eft/adapter-repository'
import {
  composeChanges,
  proposeBooleanInsert,
  sealPlan,
  settingMembers,
  type Baseline,
  type BaselineObservation,
  type ChangeCandidate,
  type ChangePlan,
  type InsertProposal,
  type Observed,
  type Preview
} from '@eft/core'
import { identify, inventory } from '@eft/discovery'
import { createBaselines, type CaptureRequest } from './baseline.js'
import { disableReason } from './eslint-rule.js'
import { releases } from './releases.js'

type Inventory = ReturnType<typeof inventory>

const settings = [
  { capability: 'quality.type-safety', key: 'compilerOptions.strict', technology: 'typescript' },
  {
    capability: 'angular.template-type-safety',
    key: 'angularCompilerOptions.strictTemplates',
    technology: 'angular'
  }
] as const

const join = (dir: string, name: string): string => (dir === '.' ? name : dir + '/' + name)

/** What leaving the setting out means, when every known version agrees and at least one is known. */
function absence(project: Project, technology: 'typescript' | 'angular'): 'off' | 'on' | null {
  const found = project.technologies.find((t) => t.id === technology)
  const known = [found?.installedVersion, found?.resolvedVersion].flatMap(
    (v: TechnologyVersion | undefined) => (v?.state === 'known' ? [v.value] : [])
  )
  const all = (release: RegExp): boolean => known.length > 0 && known.every((v) => release.test(v))
  return all(releases[technology].off) ? 'off' : all(releases[technology].on) ? 'on' : null
}

const isConfig = (path: string): boolean => /(^|\/)tsconfig[\w.-]*\.json$/u.test(path)

/** The local bases of a configuration, in order, or null when one of them cannot be read here. */
function bases(data: Inventory, path: string): { local: string[]; packaged: boolean } | null {
  const declared = data.files.get(path)?.['extends']
  const refs: unknown[] = declared === undefined ? [] : Array.isArray(declared) ? declared : [declared]
  const local: string[] = []
  let packaged = false
  for (const ref of refs) {
    if (typeof ref !== 'string') return null
    if (!/^[./\\]/u.test(ref)) {
      packaged = true
      continue
    }
    const target = /^\.\.?\//u.test(ref) ? relative(path, ref) : undefined
    const file = target && (target.endsWith('.json') ? target : target + '.json')
    if (!file || !isConfig(file) || !data.originals.has(file)) return null
    local.push(file)
  }
  return { local, packaged }
}

/** Configuration paths that build tools name explicitly. Null stands for one that cannot be told. */
function named(data: Inventory): (string | null)[] {
  const found: (string | null)[] = []
  const walk = (value: unknown, base: string, here: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, base, here)
      return
    }
    if (!value || typeof value !== 'object') return
    for (const [key, item] of Object.entries(value)) {
      if (key !== 'tsConfig') {
        walk(item, base, here)
        continue
      }
      const refs: unknown[] = Array.isArray(item) ? item : [item]
      for (const ref of refs) {
        if (typeof ref !== 'string') {
          found.push(null)
          continue
        }
        const expanded = ref
          .replace(/^\{workspaceRoot\}\//u, '')
          .replace(/^\{projectRoot\}\//u, here === '.' ? '' : here + '/')
        found.push(join(base, expanded.replace(/^\.\//u, '')))
      }
    }
  }
  for (const [path, content] of data.files) {
    const tool = /(^|\/)(angular|project)\.json$/u.exec(path)
    if (!tool) continue
    // Angular paths start at the workspace file; Nx paths start at the root.
    const cut = path.lastIndexOf('/')
    const here = cut < 0 ? '.' : path.slice(0, cut)
    walk(content, tool[2] === 'angular' ? here : '.', here)
  }
  return found
}

/** Whether every configuration that could inherit the target is visible and readable. */
function readable(data: Inventory): boolean {
  return (
    !data.strays.size &&
    // Something was not walked, so a configuration could be there.
    !['depth-limit', 'unreadable-directory', 'unreadable-root'].some((code) => data.issues.has(code)) &&
    ![...data.blocked].some((path) => isConfig(path) || /(^|\/)(angular|project)\.json$/u.test(path)) &&
    [...data.originals.keys()].every((path) => bases(data, path) !== null) &&
    named(data).every((path) => path !== null && data.originals.has(path))
  )
}

interface Effective {
  /** Settings after inheritance, as TypeScript merges them: later bases and the file itself win. */
  readonly options: Readonly<Record<string, unknown>>
  readonly heir: boolean
  readonly packaged: boolean
}
/**
 * A solution file compiles nothing itself, and a reference does not pass options on. A setting
 * written there counts only when each configuration it points to, and each one a build tool
 * names, also extends it. A referenced file that points further is not followed.
 */
function covers(data: Inventory, path: string, inherits: (file: string) => boolean): boolean {
  const references = data.files.get(path)?.['references']
  if (!Array.isArray(references) || !references.length) return false
  if (!named(data).every((file) => file === path || (!!file && inherits(file)))) return false
  return references.every((reference) => {
    const to = record(reference)['path']
    if (typeof to !== 'string' || /^[/\\]|^[a-z]:|\\/iu.test(to)) return false
    const target = relative(path, /^\.\.?(\/|$)/u.test(to) ? to : './' + to)
    // A directory reference is another project's configuration, and stays with a person.
    if (!target?.endsWith('.json') || target === path || !data.originals.has(target)) return false
    const further = data.files.get(target)?.['references']
    return (further === undefined || (Array.isArray(further) && !further.length)) && inherits(target)
  })
}

/** Whether a configuration names a package of this repository as its base, which makes it a user unseen. */
function extendsOwnPackage(data: Inventory): boolean {
  const own = [...data.files].flatMap(([path, content]) =>
    /(^|\/)package\.json$/u.test(path) && !path.includes('node_modules/') && typeof content['name'] === 'string'
      ? [content['name']]
      : []
  )
  return [...data.originals.keys()].some((path) => {
    const declared = data.files.get(path)?.['extends']
    const refs: unknown[] = Array.isArray(declared) ? declared : [declared]
    return refs.some(
      (ref) => typeof ref === 'string' && own.some((name) => ref === name || ref.startsWith(name + '/'))
    )
  })
}

/** One evaluation per file, so repeated and shared bases cost nothing more. */
function evaluator(
  data: Inventory,
  target: string,
  section: string,
  added: string
): (path: string) => Effective {
  const done = new Map<string, Effective>()
  const open = new Set<string>()
  const visit = (path: string): Effective => {
    const cached = done.get(path)
    if (cached) return cached
    const found = bases(data, path)
    // A cycle or an unreadable base leaves the settings unknown.
    if (!found || open.has(path) || open.size >= 64) return { options: {}, heir: false, packaged: true }
    open.add(path)
    let options: Record<string, unknown> = {}
    let heir = path === target
    let packaged = found.packaged
    for (const base of found.local) {
      const inherited = visit(base)
      options = { ...options, ...inherited.options }
      heir ||= inherited.heir
      packaged ||= inherited.packaged
    }
    options = { ...options, ...record(data.files.get(path)?.[section]) }
    // The target is read as it would be after the insertion.
    if (path === target) options[added] = true
    open.delete(path)
    const result = { options, heir, packaged }
    done.set(path, result)
    return result
  }
  return visit
}

/** The deepest project that holds a file, or none. */
function owner(projects: readonly Project[], path: string): Project['id'] | null {
  const holding = projects.filter((p) => p.relativePath === '.' || path.startsWith(p.relativePath + '/'))
  return holding.sort((a, b) => b.relativePath.length - a.relativePath.length)[0]?.id ?? null
}

async function propose(
  data: Inventory,
  projects: readonly Project[],
  project: Project,
  setting: (typeof settings)[number]
): Promise<{ state: Observed['state']; editable: boolean; proposal?: InsertProposal }> {
  const unknown = { state: 'unknown', editable: false } as const
  // A project's own file, or the one at the root that every configuration of the project inherits,
  // as in an Angular CLI workspace.
  const own = join(project.relativePath, 'tsconfig.json')
  const configs = [...data.originals.keys()].filter((file) => owner(projects, file) === project.id)
  const path = data.originals.has(own) || !configs.length ? own : 'tsconfig.json'
  const bytes = data.originals.get(path)
  const left = absence(project, setting.technology)
  if (!bytes || !left || !readable(data)) return unknown
  const [section, name] = setting.key.split('.') as [string, string]
  const evaluate = evaluator(data, path, section, name)
  const heirs = [...data.originals.keys()]
    .filter((other) => other !== path)
    .map((other) => ({ other, ...evaluate(other) }))
    .filter((config) => config.heir)
  if (path !== own && !configs.every((file) => heirs.some((h) => h.other === file))) return unknown
  // A script project below a root configuration, with none of its own, uses the root one.
  const borrowed = projects.filter(
    (p) =>
      p.id !== project.id &&
      path === 'tsconfig.json' &&
      (p.technologies.some((t) => t.id === 'typescript' || t.id === 'angular') ||
        [...data.texts.keys()].some((f) => f.startsWith(p.relativePath + '/') && /\.[cm]?tsx?$/u.test(f))) &&
      !data.originals.has(join(p.relativePath, 'tsconfig.json'))
  )
  const users = new Set<Project['id']>(borrowed.map((p) => p.id))
  let stranger = false
  for (const file of [path, ...heirs.map((h) => h.other)]) {
    const id = owner(projects, file)
    // The file itself at the root may belong to no project: it compiles nothing of its own.
    if (id) users.add(id)
    else if (file !== path) stranger = true
  }
  users.add(project.id)
  const others = [...users].filter((id) => id !== project.id)
  // A shared file is changed only when every project that uses it is known, and the setting
  // would mean the same to each of them.
  const known =
    !stranger &&
    [...users].every((id) => {
      const used = projects.find((p) => p.id === id)!
      const has = used.technologies.some((t) => t.id === setting.technology)
      return has ? absence(used, setting.technology) === left : setting.technology === 'angular'
    })
  // A change that reaches beyond the project needs the whole repository to have been seen.
  if ((path !== own || others.length) && (data.unseen.size || extendsOwnPackage(data))) return unknown
  const shared = stranger || (others.length > 0 && !known)
  const usedBy =
    others.length && known
      ? [...users].map((id) => projects.find((p) => p.id === id)!.relativePath).sort()
      : undefined
  // Any value but true, null included, leaves the setting off in an heir.
  const watched = [name, ...settingMembers[setting.key]]
  if (setting.technology === 'angular') watched.push('fullTemplateTypeCheck')
  if (heirs.some((h) => watched.some((key) => Object.hasOwn(h.options, key) && h.options[key] !== true)))
    return { state: 'contrary', editable: false }
  if (heirs.some((h) => h.packaged)) return unknown
  try {
    const covered = covers(data, path, (file) => heirs.some((h) => h.other === file))
    // Where leaving it out means on, only a written `false` is worth changing.
    const replace = left === 'on'
    const proposal = await proposeBooleanInsert({
      path,
      key: setting.key,
      bytes,
      shared,
      covered,
      replace,
      ...(usedBy ? { usedBy } : {})
    })
    return { state: proposal.state, editable: proposal.editable, proposal }
  } catch (error) {
    // A directory name the plan vocabulary refuses leaves the change to a person.
    if ((error as Error).message === 'invalid-effect') return unknown
    throw error
  }
}

function applicability(observation: BaselineObservation): Observed['applicability'] {
  if (observation.state?.['applicability'] === 'applicable') return 'applicable'
  return observation.reason === 'not-applicable' ? 'not-applicable' : 'unknown'
}

export interface ChangePlanner {
  plan: (request: CaptureRequest) => Promise<{ baseline: Baseline; plan: ChangePlan }>
}

/**
 * Derives a change plan from a passive reading of the project. It writes nothing and runs nothing
 * from it. Only pass the trusted EFT domain schema.
 */
export function createChangePlanner(
  domainSchema: object,
  clock: () => Date = () => new Date()
): ChangePlanner {
  return {
    async plan(request: CaptureRequest): Promise<{ baseline: Baseline; plan: ChangePlan }> {
      const baseline = await createBaselines(domainSchema, clock).capture(request)
      const data = inventory(request.root)
      const workspace = identify(data).workspace
      const projects = workspace?.projects ?? []
      const candidates: ChangeCandidate[] = []
      const previews: Preview[] = []
      const seen = new Set<string>()
      for (const observation of baseline.content.observations) {
        const { scope, capabilityId } = observation
        const applies = applicability(observation)
        const key = JSON.stringify([scope, capabilityId])
        if (seen.has(key) || applies === 'not-applicable') continue
        seen.add(key)
        const target = { scope, capabilityId }
        const setting = settings.find((s) => s.capability === capabilityId)
        if (setting && scope.kind === 'project') {
          const project = projects.find((p) => p.id === scope.projectId)
          if (!project) continue
          // Without the technology there is nothing to set.
          if (!project.technologies.some((t) => t.id === setting.technology)) continue
          const { state, editable, proposal } = await propose(data, projects, project, setting)
          candidates.push({
            target,
            observed: { applicability: applies, state, editable, providers: 1, qualified: false },
            ...(proposal?.effect ? { effect: proposal.effect } : {})
          })
          if (proposal?.preview) previews.push(proposal.preview)
        }
        if (capabilityId === 'quality.lint') {
          // One linter for the whole workspace, as Angular CLI sets up, is installed at the root,
          // where no project is.
          const project =
            scope.kind === 'project'
              ? projects.find((p) => p.id === scope.projectId)
              : workspace && !projects.some((p) => p.relativePath === '.')
                ? { relativePath: '.', technologies: workspace.technologies }
                : undefined
          if (project) {
            const rule = await disableReason(data, project, target, applies)
            candidates.push(...rule.candidates)
            previews.push(...rule.previews)
          }
        }
        if (capabilityId === 'documentation.architecture' && scope.kind === 'workspace') {
          // A passive search never proves that no documentation exists, so nothing is created.
          if (observation.state?.['availability'] !== 'present')
            candidates.push({
              target,
              observed: {
                applicability: applies,
                state: 'unknown',
                editable: false,
                providers: 1,
                qualified: false
              }
            })
        }
      }
      const changes = await composeChanges(candidates)
      return { baseline, plan: await sealPlan(baseline, changes, previews, clock().toISOString()) }
    }
  }
}

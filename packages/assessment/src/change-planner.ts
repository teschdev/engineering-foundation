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

type Inventory = ReturnType<typeof inventory>

const settings = [
  { capability: 'quality.type-safety', key: 'compilerOptions.strict', technology: 'typescript' },
  {
    capability: 'angular.template-type-safety',
    key: 'angularCompilerOptions.strictTemplates',
    technology: 'angular'
  }
] as const
// Where an absent setting still means off. Newer majors turn these on by default.
const majors = { typescript: [5], angular: [17, 18, 19, 20, 21] } as const

const join = (dir: string, name: string): string => (dir === '.' ? name : dir + '/' + name)

function proven(project: Project, technology: 'typescript' | 'angular'): boolean {
  const found = project.technologies.find((t) => t.id === technology)
  const known = (v: TechnologyVersion | undefined): string | undefined =>
    v?.state === 'known' ? v.value : undefined
  const version = known(found?.installedVersion) ?? known(found?.resolvedVersion)
  return !!version && (majors[technology] as readonly number[]).includes(Number(version.split('.')[0]))
}

interface Chain {
  /** The configuration itself and every local file it inherits, directly or not. */
  readonly files: ReadonlySet<string>
  /** True when some base is not a local relative file, so its settings are not known here. */
  readonly opaque: boolean
}
function chain(data: Inventory, path: string): Chain {
  const files = new Set<string>()
  let opaque = false
  const queue = [path]
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (files.has(next)) continue
    files.add(next)
    const declared = data.files.get(next)?.['extends']
    if (declared === undefined) continue
    const refs: unknown[] = Array.isArray(declared) ? declared : [declared]
    for (const ref of refs) {
      const target = typeof ref === 'string' && /^\.\.?\//u.test(ref) ? relative(next, ref) : undefined
      if (target) queue.push(target.endsWith('.json') ? target : target + '.json')
      else opaque = true
    }
  }
  return { files, opaque }
}
/** The deepest project that holds a file, or none. */
function owner(projects: readonly Project[], path: string): string | null {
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
  if (!proven(project, setting.technology)) return unknown
  const local = join(project.relativePath, 'tsconfig.json')
  const path = data.originals.has(local) ? local : 'tsconfig.json'
  const bytes = data.originals.get(path)
  if (!bytes) return unknown
  const heirs = [...data.originals.keys()]
    .filter((other) => other !== path)
    .map((other) => ({ other, ...chain(data, other) }))
    .filter((heir) => heir.files.has(path))
  // An unreadable configuration could be another user of this file.
  const unread = [...data.blocked].some((p) => /(^|\/)tsconfig[\w.-]*\.json$/u.test(p))
  const users = projects.filter((p) => {
    const own = join(p.relativePath, 'tsconfig.json')
    return (data.originals.has(own) ? own : 'tsconfig.json') === path
  })
  const shared = unread || users.length > 1 || heirs.some((h) => owner(projects, h.other) !== project.id)
  // A configuration that inherits this file and turns the setting off decides otherwise.
  const [section, name] = setting.key.split('.') as [string, string]
  const off = new Set([name, ...settingMembers[setting.key]])
  if (setting.technology === 'angular') off.add('fullTemplateTypeCheck')
  const overridden = heirs.some((heir) =>
    [...heir.files].some(
      (file) =>
        file !== path &&
        Object.entries(record(data.files.get(file)?.[section])).some(
          ([key, value]) => value === false && off.has(key)
        )
    )
  )
  if (overridden) return { state: 'contrary', editable: false }
  if (heirs.some((h) => h.opaque)) return unknown
  try {
    const proposal = await proposeBooleanInsert({ path, key: setting.key, bytes, shared })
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
      const projects = identify(data).workspace?.projects ?? []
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

// SPDX-License-Identifier: MPL-2.0
import { flatConfig } from '@eft/adapter-typescript'
import { record } from '@eft/adapter-repository'
import type { Project } from '@eft/contracts'
import {
  documentTemplates,
  installable,
  installRisk,
  loadedModules,
  type ModuleStyle,
  proposeConfigLoad,
  proposeDocument,
  type ChangeCandidate,
  type ChangeTarget,
  type Effect,
  type Observed,
  type Preview
} from '@eft/core'
import { inventory, rulePackages } from '@eft/discovery'

type Inventory = ReturnType<typeof inventory>
const join = (dir: string, name: string): string => (dir === '.' ? name : dir + '/' + name)
const plugin = rulePackages[0]

/** Installed where Node would find it from the project: beside it, or at the root. */
function installed(data: Inventory, directory: string): boolean {
  return [directory, '.'].some((at) => data.files.has(join(at, `node_modules/${plugin}/package.json`)))
}

/**
 * Where the plugin would be added: the project's manifest, or else the root's. 'declared' is one that
 * names it already, where installing is for the person. Without a lockfile nothing is added.
 */
function toInstall(data: Inventory, directory: string): Extract<Effect, { kind: 'add-dependency' }> | 'declared' {
  const own = join(directory, 'package.json')
  const path = data.files.has(own) ? own : 'package.json'
  const manifest = data.files.get(path)
  const declares = [path, 'package.json'].some((file) =>
    ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].some((section) =>
      Object.hasOwn(record(data.files.get(file)?.[section]), plugin)
    )
  )
  if (!manifest || declares || !data.files.has('package-lock.json')) return 'declared'
  return { kind: 'add-dependency', path, name: plugin, version: installable[plugin] }
}

/**
 * The configuration ESLint reads here, and how it is written, when its bytes were read. ESLint takes
 * the `.js` name first, then `.mjs`, then `.cjs`. A `.js` file is what its package says it is.
 */
function configuration(data: Inventory, directory: string): { path: string; style: ModuleStyle } | null {
  for (const extension of ['js', 'mjs', 'cjs'] as const) {
    const path = join(directory, `eslint.config.${extension}`)
    if (data.blocked.has(path)) return null
    if (!data.lintConfigs.has(path)) continue
    if (extension !== 'js') return { path, style: extension === 'mjs' ? 'esm' : 'commonjs' }
    // The nearest manifest decides: the project's own, or else the one at the root.
    const manifest = data.files.get(join(directory, 'package.json')) ?? data.files.get('package.json')
    return { path, style: manifest?.['type'] === 'module' ? 'esm' : 'commonjs' }
  }
  return null
}

export interface Rule {
  readonly candidates: ChangeCandidate[]
  readonly previews: Preview[]
}

/**
 * The first rule EFT can add: every `eslint-disable` says why. The rules go in a file of their
 * own, and the project's configuration gets one line that loads it, last of the two.
 */
export async function disableReason(
  data: Inventory,
  project: Pick<Project, 'relativePath' | 'technologies'>,
  target: ChangeTarget,
  applicability: Observed['applicability']
): Promise<Rule> {
  const nothing: Rule = { candidates: [], previews: [] }
  if (!project.technologies.some((t) => t.id === 'eslint')) return nothing
  const directory = project.relativePath
  const observed = (state: Observed['state'], editable: boolean): Observed => ({
    applicability,
    state,
    editable,
    providers: 1,
    qualified: false
  })
  const left = (state: Observed['state']): Rule => ({
    candidates: [{ target, observed: observed(state, false) }],
    previews: []
  })
  const config = configuration(data, directory)
  if (!config) return left('unknown')
  const { path, style } = config
  const template = style === 'esm' ? 'eslint-disable-reason' : 'eslint-disable-reason-commonjs'
  const text = data.texts.get(path) ?? new TextDecoder().decode(data.lintConfigs.get(path)!)
  const rules = join(directory, loadedModules[style].file)
  const kept = data.lintConfigs.get(rules)
  const ours = kept !== undefined && new TextDecoder().decode(kept) === documentTemplates[template]
  if (text.includes(loadedModules[style].file)) return ours ? nothing : left('unknown')
  // A file of another content, or one that cannot be read, or the plugin already named by the project.
  if ((kept && !ours) || data.blocked.has(rules) || text.includes('eslint-comments')) return left('unknown')
  const load = await proposeConfigLoad({ path, bytes: data.lintConfigs.get(path)!, points: flatConfig(text, style) })
  if (!load.effect) return left('absent')
  const dependency = installed(data, directory) ? null : toInstall(data, directory)
  if (dependency === 'declared') return left('absent')
  const create = ours
    ? null
    : await proposeDocument({
        path: rules,
        template,
        destination: 'absent',
        directory: 'present'
      })
  // In order: the package, the file of rules, and the line that loads it.
  const effects: Effect[] = [...(dependency ? [dependency] : []), ...(create ? [create.effect!] : []), load.effect]
  return {
    candidates: effects.map((effect, index) => ({
      target,
      observed: observed('absent', true),
      effect,
      ...(index ? { requires: effects.slice(0, index) } : {})
    })),
    previews: [
      ...(dependency
        ? [{ path: dependency.path, name: plugin, version: installable[plugin], risk: installRisk } as const]
        : []),
      ...(create ? [create.preview!] : []),
      load.preview!
    ]
  }
}

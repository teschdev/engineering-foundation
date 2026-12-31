// SPDX-License-Identifier: MPL-2.0
import { flatConfig } from '@eft/adapter-typescript'
import type { Project } from '@eft/contracts'
import {
  documentTemplates,
  loadedModule,
  proposeConfigLoad,
  proposeDocument,
  type ChangeCandidate,
  type ChangeTarget,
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

/** The configuration ESLint reads here, when it is an ES module whose bytes were read. */
function configuration(data: Inventory, directory: string): string | null {
  const module = join(directory, 'eslint.config.mjs')
  const script = join(directory, 'eslint.config.js')
  // ESLint takes the `.js` name first. It is an ES module only when the package says so.
  if (data.lintConfigs.has(script) || data.blocked.has(script))
    return data.files.get(join(directory, 'package.json'))?.['type'] === 'module' && data.lintConfigs.has(script)
      ? script
      : null
  return data.lintConfigs.has(module) ? module : null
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
  project: Project,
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
  const path = configuration(data, directory)
  if (!path) return left('unknown')
  const text = data.texts.get(path) ?? new TextDecoder().decode(data.lintConfigs.get(path)!)
  const rules = join(directory, loadedModule.slice(2))
  const kept = data.lintConfigs.get(rules)
  const ours = kept !== undefined && new TextDecoder().decode(kept) === documentTemplates['eslint-disable-reason']
  if (text.includes(loadedModule)) return ours ? nothing : left('unknown')
  // A file of another content, or one that cannot be read, or the plugin already named by the project.
  if ((kept && !ours) || data.blocked.has(rules) || text.includes('eslint-comments')) return left('unknown')
  const load = await proposeConfigLoad({ path, bytes: data.lintConfigs.get(path)!, points: flatConfig(text) })
  if (!load.effect || !installed(data, directory)) return left('absent')
  const create = ours
    ? null
    : await proposeDocument({
        path: rules,
        template: 'eslint-disable-reason',
        destination: 'absent',
        directory: 'present'
      })
  return {
    candidates: [
      ...(create ? [{ target, observed: observed('absent', true), effect: create.effect! }] : []),
      {
        target,
        observed: observed('absent', true),
        effect: load.effect,
        ...(create ? { requires: [create.effect!] } : {})
      }
    ],
    previews: [...(create ? [create.preview!] : []), load.preview!]
  }
}

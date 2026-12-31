// SPDX-License-Identifier: MPL-2.0
import { flatConfig } from '@eft/adapter-typescript'
import type { Project } from '@eft/contracts'
import {
  documentTemplates,
  loadedModules,
  type ModuleStyle,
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
  if (!load.effect || !installed(data, directory)) return left('absent')
  const create = ours
    ? null
    : await proposeDocument({
        path: rules,
        template,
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

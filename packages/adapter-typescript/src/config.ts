// SPDX-License-Identifier: MPL-2.0
import { relative, record, type View } from '@eft/adapter-repository'

export interface Option {
  value: unknown
  source: string
}

export interface Config {
  path: string
  options: Map<string, Option>
  issues: string[]
}

export function resolveConfig(
  view: View,
  path: string,
  section: 'compilerOptions' | 'angularCompilerOptions'
): Config {
  const options = new Map<string, Option>()
  const active = new Set<string>()
  const issues = new Set<string>()
  let count = 0
  function visit(file: string): void {
    if (++count > 64 || active.size >= 16) {
      issues.add('inheritance-limit')
      return
    }
    if (active.has(file)) {
      issues.add('inheritance-cycle')
      return
    }
    const doc = view.files.get(file)
    if (!doc || !/(^|\/)tsconfig[\w.-]*\.json$/.test(file)) {
      issues.add('configuration-unavailable')
      return
    }
    active.add(file)
    if (section === 'angularCompilerOptions' && record(doc.angularCompilerOptions).extends !== undefined)
      issues.add('unsupported-angular-inheritance')
    const bases = doc.extends
    const version = view.technologies.find((t) => t.id === 'typescript')
    const known =
      version?.installedVersion.state === 'known' ? version.installedVersion : version?.resolvedVersion
    if (
      Array.isArray(bases) &&
      (section !== 'compilerOptions' || known?.state !== 'known' || !/^(?:5\.\d+|6\.0)\.\d+$/.test(known.value))
    ) {
      issues.add('unsupported-multiple-bases')
    } else if (bases !== undefined) {
      const refs: unknown[] = Array.isArray(bases) ? bases : [bases]
      if (!refs.length || refs.length > 16) issues.add('invalid-bases')
      else
        for (const ref of refs) {
          const target = typeof ref === 'string' && /^\.\.?\//.test(ref) ? relative(file, ref) : undefined
          if (!target) issues.add('blocked-base')
          else visit(target.endsWith('.json') ? target : target + '.json')
        }
    }
    const raw = doc[section]
    if (raw !== undefined && raw !== record(raw)) issues.add('invalid-options')
    const entries = Object.entries(record(raw))
    if (entries.length > 256) issues.add('option-limit')
    else for (const [key, value] of entries) options.set(key, { value, source: file })
    active.delete(file)
  }
  visit(path)
  return { path, options, issues: [...issues].sort() }
}

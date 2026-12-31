// SPDX-License-Identifier: MPL-2.0
import { local, relative, record, type Observer, type View } from '@eft/adapter-repository'

function ordered(value: unknown): unknown[] {
  const data = record(value)
  return Object.keys(data)
    .sort()
    .map((key) => data[key])
}

export function targets(view: View): { file: string; name: string; target: Record<string, unknown> }[] {
  const result: { file: string; name: string; target: Record<string, unknown> }[] = []
  for (const [file, doc] of view.files) {
    const nx = file === local(view.root, 'project.json')
    if (!nx && !/(^|\/)angular\.json$/.test(file)) continue
    for (const raw of nx ? [doc] : ordered(doc.projects)) {
      const item = record(raw)
      if (!nx) {
        const path = typeof item.root === 'string' ? relative(file, item.root || '.') : undefined
        if (path === undefined || (!view.workspace && (path || '.') !== view.root)) continue
      }
      const entries = record(item.architect ?? item.targets)
      for (const name of ['build', 'test'])
        if (name in entries) result.push({ file, name, target: record(entries[name]) })
    }
  }
  return result
}

export function configPaths(view: View, out: Observer): string[] {
  const files = new Set<string>()
  for (const { file, name, target } of targets(view)) {
    for (const raw of [target.options, ...ordered(target.configurations)]) {
      const ref = record(raw).tsConfig
      if (ref === undefined) continue
      const path =
        typeof ref === 'string'
          ? relative(file.endsWith('project.json') ? 'project.json' : file, ref)
          : undefined
      if (!path || !view.files.has(path)) {
        out.limit('unresolved-target-configuration')
        continue
      }
      files.add(path)
      out.fact(file, 'target-configuration', { name, path }, 'configuration', 'tsConfig')
    }
  }
  return [...files].sort()
}

interface TemplateConfig {
  path: string
  options: ReadonlyMap<string, { value: unknown; source: string }>
  issues: readonly string[]
}
/** From Angular 22, templates are checked strictly when nothing says otherwise. */
export function strictByDefault(view: View): boolean {
  const core = view.technologies.find((t) => t.id === 'angular')
  const found = core?.installedVersion.state === 'known' ? core.installedVersion : core?.resolvedVersion
  return found?.state === 'known' && /^22\.\d+\.\d+$/.test(found.value)
}
export function templates(configs: readonly TemplateConfig[], out: Observer, onByDefault = false): void {
  for (const cfg of configs) {
    if (!onByDefault && !cfg.options.has('strictTemplates')) out.limit('template-strictness-unspecified')
    if (cfg.issues.length) {
      out.limit('template-inheritance-incomplete')
      continue
    }
    for (const key of [
      'strictTemplates',
      'strictInputTypes',
      'strictNullInputTypes',
      'strictAttributeTypes',
      'strictSafeNavigationTypes'
    ]) {
      const option = cfg.options.get(key)
      if (!option) continue
      if (typeof option.value !== 'boolean') {
        out.limit('invalid-template-flag')
        continue
      }
      out.fact(
        cfg.path,
        'effective-template-option',
        { key, value: option.value, origin: option.source },
        'static-analysis',
        'angularCompilerOptions.' + key
      )
      if (key === 'strictTemplates') out.control('present', 'verified')
    }
    if (onByDefault && !cfg.options.has('strictTemplates')) {
      out.fact(
        cfg.path,
        'effective-template-option',
        { key: 'strictTemplates', value: true, origin: cfg.path, byDefault: true },
        'static-analysis',
        'angularCompilerOptions.strictTemplates'
      )
      out.control('present', 'verified')
    }
  }
  if (!onByDefault && !configs.some((c) => c.options.has('strictTemplates')))
    out.limit('template-strictness-unspecified')
}

// Match complete executor IDs only. A shared workspace dependency cannot identify an app.
const angularExecutors = new Set([
  '@nx/angular:application',
  '@nx/angular:webpack-browser',
  '@nx/angular:package',
  '@nx/angular:ng-packagr-lite',
  '@angular/build:application',
  '@angular-devkit/build-angular:application',
  '@angular-devkit/build-angular:browser',
  '@angular-devkit/build-angular:browser-esbuild',
  '@angular-devkit/build-angular:ng-packagr'
])

export function hasAngularExecutor(project: Record<string, unknown>): boolean {
  return Object.values(record(project.targets)).some((target) => {
    const executor = record(target).executor
    return typeof executor === 'string' && angularExecutors.has(executor)
  })
}

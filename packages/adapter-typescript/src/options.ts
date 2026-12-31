// SPDX-License-Identifier: MPL-2.0
import { local, onRelease, relative, record, type Observer, type View } from '@eft/adapter-repository'
import { resolveConfig, type Config } from './config.js'

export function configurations(
  view: View,
  out: Observer,
  angular: boolean,
  targets: readonly string[]
): Config[] {
  const paths = new Set(
    [...view.files.keys()].filter((p) => view.owns(p) && /(^|\/)tsconfig[\w.-]*\.json$/.test(p))
  )
  for (const target of targets) paths.add(target)
  const primary = local(view.root, 'tsconfig.json')
  if (!paths.size || view.blocked.has(primary)) paths.add(primary)
  const configs: Config[] = []
  for (const path of paths) {
    if (configs.length >= 64) {
      out.limit('configuration-limit')
      break
    }
    const doc = view.files.get(path)
    if (doc?.references !== undefined) {
      if (!Array.isArray(doc.references) || doc.references.length > 64) out.limit('invalid-references')
      else
        for (const entry of doc.references) {
          const ref = record(entry).path
          const target = typeof ref === 'string' ? relative(path, ref) : undefined
          const resolved = target && (target.endsWith('.json') ? target : target + '/tsconfig.json')
          if (resolved && view.files.has(resolved)) {
            out.fact(path, 'project-reference', { target: resolved }, 'configuration', 'references')
            if (view.owns(resolved)) paths.add(resolved)
          } else out.limit('unresolved-reference')
        }
    }
    const cfg = resolveConfig(view, path, angular ? 'angularCompilerOptions' : 'compilerOptions')
    for (const issue of cfg.issues) out.limit(issue)
    configs.push(cfg)
  }
  return configs
}
export function strictness(view: View, out: Observer, targets: readonly string[]): void {
  const version = view.technologies.find((t) => t.id === 'typescript')
  const ts = version?.installedVersion.state === 'known' ? version.installedVersion : version?.resolvedVersion
  if (ts?.state === 'known' && !/^(?:5\.\d|6\.0)\.\d+$/.test(ts.value)) {
    out.limit('unsupported-typescript-version')
    return
  }
  const keys = [
    'strict',
    'noImplicitAny',
    'strictNullChecks',
    'strictFunctionTypes',
    'strictBindCallApply',
    'strictPropertyInitialization',
    'noImplicitThis',
    'useUnknownInCatchVariables'
  ]
  if (ts?.state === 'known' && /^(?:5\.[6-9]|6)\./.test(ts.value)) keys.push('strictBuiltinIteratorReturn')
  const checked = [...keys, 'exactOptionalPropertyTypes']
  for (const cfg of configurations(view, out, false, targets)) {
    // From TypeScript 6, `strict` is on when nothing says otherwise.
    const onByDefault = onRelease(view, cfg.path, 'typescript', /^6\.0\.\d+$/)
    const written = cfg.options.get('strict')
    const group = written ?? (onByDefault ? { value: true, source: cfg.path } : undefined)
    if (
      cfg.issues.length ||
      checked.some((k) => cfg.options.has(k) && typeof cfg.options.get(k)?.value !== 'boolean')
    ) {
      out.fact(cfg.path, 'unresolved-strictness', {}, 'configuration')
      out.limit('invalid-or-unresolved-strictness')
      continue
    }
    // TS5052 checks explicit dependent options after inheritance. Only the
    // prerequisite falls back to the strict group, as in verifyCompilerOptions.
    const nullOption = cfg.options.get('strictNullChecks') ?? group
    const nullChecks = nullOption?.value
    const requiresNullChecks =
      cfg.options.get('strictPropertyInitialization')?.value === true ||
      cfg.options.get('exactOptionalPropertyTypes')?.value === true
    if (requiresNullChecks && nullChecks !== true) {
      out.limit('requires-strict-null-checks')
      for (const key of checked) {
        const option = cfg.options.get(key)
        if (typeof option?.value !== 'boolean') continue
        out.fact(
          cfg.path,
          'declared-compiler-option',
          { key, value: option.value, origin: option.source },
          'configuration',
          'compilerOptions.' + key
        )
      }
      continue
    }
    if (!onByDefault && !keys.some((k) => cfg.options.has(k))) {
      out.limit('strictness-unspecified')
      continue
    }
    for (const key of keys) {
      const direct = cfg.options.get(key)
      const option = direct ?? group
      if (typeof option?.value !== 'boolean') continue
      // The checker gates TS2564 on both flags even when strict supplies the default.
      const initialization = key === 'strictPropertyInitialization'
      const value = option.value && (!initialization || nullChecks === true)
      out.fact(
        cfg.path,
        'effective-compiler-option',
        {
          key,
          value,
          origin: option.source,
          fromGroup: !direct,
          ...(!direct && !written ? { byDefault: true } : {}),
          ...(initialization && nullOption ? { nullChecksOrigin: nullOption.source } : {})
        },
        'static-analysis',
        'compilerOptions.' + key
      )
    }
    out.control('present', 'verified')
  }
}

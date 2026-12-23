// SPDX-License-Identifier: MPL-2.0
import { record, local, type View, type Observer } from '@eft/adapter-repository'
type Parse = (path: string, text: string) => unknown
function configs(
  view: View,
  out: Observer,
  pattern: RegExp,
  parse: Parse
): [string, Record<string, unknown>][] {
  const result: [string, Record<string, unknown>][] = []
  for (const [path, doc] of view.files) if (view.owns(path) && pattern.test(path)) result.push([path, doc])
  for (const [path, text] of view.texts) {
    if (!view.owns(path) || !pattern.test(path)) continue
    out.fact(path, 'executable-configuration', {}, 'file')
    const value = parse(path, text)
    if (!value) {
      out.limit('dynamic-configuration')
      continue
    }
    for (const part of Array.isArray(value) ? value : [value]) {
      if (part !== record(part)) {
        out.limit('invalid-configuration')
        continue
      }
      result.push([path, record(part)])
    }
  }
  return result
}
function manifest(view: View): Record<string, unknown> {
  return view.files.get(local(view.root, 'package.json')) ?? {}
}
export function lint(view: View, out: Observer, parse: Parse): void {
  const pkg = manifest(view)
  const path = local(view.root, 'package.json')
  const eslint = view.technologies.find((t) => t.id === 'eslint')
  if (eslint)
    out.fact(
      eslint.source,
      'lint-tool',
      {
        declared: eslint.declaredVersion.state === 'known',
        installed: eslint.installedVersion.state === 'known',
        declaredVersion: eslint.declaredVersion.state === 'known' ? eslint.declaredVersion.value : null,
        installedVersion: eslint.installedVersion.state === 'known' ? eslint.installedVersion.value : null
      },
      'configuration'
    )
  if (typeof record(pkg.scripts).lint === 'string')
    out.fact(path, 'lint-script', {}, 'configuration', 'scripts.lint')
  const docs = configs(
    view,
    out,
    /(^|\/)(eslint\.config\.[cm]?[jt]s|\.eslintrc(\.(json|ya?ml|c?js))?)$/,
    parse
  )
  if (pkg.eslintConfig) docs.push([path, record(pkg.eslintConfig)])
  if (docs.length > 1) out.limit('lint-composition-unresolved')
  for (const [file, doc] of docs) {
    const rules = record(doc.rules)
    const keys = Object.keys(rules).sort()
    if (doc.extends || doc.overrides || doc.files || doc.ignores || doc.ignorePatterns || doc.plugins)
      out.limit('lint-composition-unresolved')
    let enabled = 0,
      disabled = 0
    for (const [index, key] of keys.entries()) {
      const raw = rules[key]
      const level = Array.isArray(raw) ? raw[0] : raw
      if (level === 0 || level === 'off') disabled++
      else if (level === 1 || level === 2 || level === 'warn' || level === 'error') enabled++
      else {
        out.limit('invalid-severity')
        continue
      }
      const family = key.startsWith('@typescript-eslint/')
        ? 'typescript'
        : key.startsWith('@angular-eslint/')
          ? 'angular'
          : 'other'
      out.fact(file, 'rule-severity', { level, family }, 'configuration', 'rules[' + index + ']')
    }
    out.fact(file, 'lint-rules', { enabled, disabled }, 'configuration', 'rules')
    if (enabled) out.control('present', 'configured')
    else if (disabled) out.limit('only-disabled-rules')
    else out.limit('no-visible-rules')
  }
  if (!docs.length) out.limit('lint-configuration-unresolved')
}

const runnerConfig = /(^|\/)(jest|vitest|karma)\.config\.(json|[cm]?[jt]s)$/
export function unitTests(
  view: View,
  out: Observer,
  parse: Parse,
  skipped: (path: string, text: string) => number[] | undefined
): void {
  const pkg = manifest(view)
  const file = local(view.root, 'package.json')
  const command = record(pkg.scripts).test
  let runner = false
  for (const tool of ['vitest', 'jest', 'karma']) {
    if ([pkg.dependencies, pkg.devDependencies].some((d) => Object.hasOwn(record(d), tool))) {
      out.fact(file, 'test-runner', { tool }, 'configuration')
      runner = true
    }
  }
  const recognized = typeof command === 'string' && /^(vitest|jest|karma|ng test)(\s|$)/.test(command)
  if (typeof command === 'string') {
    out.fact(file, 'test-script', { recognized }, 'configuration', 'scripts.test')
    if (recognized) out.control('present', 'configured')
    else out.limit('indirect-test-script')
  }
  const docs = configs(view, out, runnerConfig, parse)
  if (pkg.jest && pkg.jest === record(pkg.jest)) docs.push([file, record(pkg.jest)])
  else if (pkg.jest !== undefined) out.limit('invalid-test-configuration')
  for (const [path, doc] of docs) {
    const options = record(doc.test ?? doc)
    out.fact(
      path,
      'test-selection',
      {
        includes: Array.isArray(options.include ?? options.testMatch),
        excludes: Array.isArray(options.exclude ?? options.testPathIgnorePatterns)
      },
      'configuration'
    )
    out.limit('test-selection-unverified')
  }
  for (const [path, text] of view.texts) {
    if (!view.owns(path) || !/\.(spec|test)\.[cm]?[jt]sx?$/.test(path)) continue
    const lines = skipped(path, text)
    if (!lines) {
      out.limit('invalid-test-source')
      continue
    }
    out.fact(path, 'test-source', { skipped: lines.length, lines: lines.slice(0, 16) })
    if (lines.length) out.finding('skipped-test-syntax', 'risk')
  }
  if (runner) out.control('present', docs.length || recognized ? 'configured' : 'unknown')
  if (!runner && typeof command !== 'string') out.limit('runner-unknown')
}
export function coverage(view: View, out: Observer, parse: Parse): void {
  const pkg = manifest(view)
  const docs = configs(view, out, runnerConfig, parse)
  if (pkg.jest) docs.push([local(view.root, 'package.json'), record(pkg.jest)])
  for (const [file, doc] of docs) {
    const options = record(doc.test ?? doc)
    const coverage = record(options.coverage)
    const enabled = options.collectCoverage ?? coverage.enabled
    const thresholds = record(options.coverageThreshold ?? coverage.thresholds)
    if (
      enabled === undefined &&
      !Object.keys(thresholds).length &&
      !options.coverageReporters &&
      !options.coverageProvider &&
      !options.coverage
    )
      continue
    const global = record(thresholds.global ?? thresholds)
    const metrics = ['lines', 'statements', 'functions', 'branches'].filter(
      (key) => typeof global[key] === 'number' && Number.isFinite(global[key])
    )
    out.fact(
      file,
      'coverage-settings',
      {
        enabled: typeof enabled === 'boolean' ? enabled : null,
        thresholds: metrics,
        values: metrics.map((key) => Number(global[key])),
        exclusions: Array.isArray(coverage.exclude ?? options.coveragePathIgnorePatterns),
        scoped: Object.values(thresholds).filter((v) => v === record(v) && v !== global).length
      },
      'configuration'
    )
    if (
      (options.coverage !== undefined && options.coverage !== coverage) ||
      (enabled !== undefined && typeof enabled !== 'boolean')
    )
      out.limit('invalid-coverage-setting')
    else out.control('present', 'configured')
    if (!metrics.length) out.limit('no-global-threshold-observed')
  }
  for (const [path, doc] of view.files)
    if (view.owns(path) && path.endsWith('coverage-summary.json')) {
      const pct = record(record(doc.total).lines).pct
      if (typeof pct === 'number' && pct >= 0 && pct <= 100) {
        out.fact(path, 'undated-coverage-artifact', { lines: pct }, 'file', 'total.lines.pct')
        out.limit('coverage-freshness-unknown')
      } else out.limit('invalid-coverage-report')
    }
}

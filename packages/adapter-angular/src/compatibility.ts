// SPDX-License-Identifier: MPL-2.0
import semver from 'semver'
import { local, type Observer, type View } from '@eft/adapter-repository'

// https://angular.dev/reference/versions — EFT matrix 1, Angular 17–21.
const ranges: Record<string, readonly [number, number, string]> = {}
for (const [major, minimum, maximum, node] of [
  [17, 2, [3, 4, 4, 5], '^18.13.0 || ^20.9.0'],
  [18, 4, [5, 6, 6], '^18.19.1 || ^20.11.1 || ^22.0.0'],
  [19, 5, [7, 8, 9], '^18.19.1 || ^20.11.1 || ^22.0.0'],
  [20, 8, [9, 9, 10, 10], '^20.19.0 || ^22.12.0 || ^24.0.0']
] as const) {
  maximum.forEach((upper, minor) => {
    ranges[major + '.' + minor] = [minimum, upper, node]
  })
}

function minors(row: readonly [number, number, string] | undefined): readonly [string, string] | undefined {
  if (!row) return undefined
  const [min, max, node] = row
  return ['>=5.' + min + '.0 <' + (max === 10 ? '6.0.0' : '5.' + max + '.0'), node]
}
export function compatibility(view: View, out: Observer): void {
  const core = view.technologies.find((t) => t.id === 'angular')
  if (!core) {
    out.limit('missing-core')
    return
  }
  let evaluated = false
  for (const origin of ['declaredVersion', 'resolvedVersion', 'installedVersion'] as const) {
    const version = core[origin]
    if (version.state !== 'known') continue
    const v = semver.parse(version.value)
    out.fact(version.source, 'angular-core', { origin, value: version.value }, 'configuration')
    if (!v || v.prerelease.length) {
      out.limit('uncertain-core')
      continue
    }
    // Whole majors. The others have one row for each minor, all on TypeScript 5.
    const rule =
      v.major === 21
        ? (['>=5.9.0 <6.0.0', '^20.19.0 || ^22.12.0 || ^24.0.0'] as const)
        : v.major === 22
          ? (['>=6.0.0 <6.1.0', '^22.22.3 || ^24.15.0 || >=26.0.0'] as const)
          : minors(ranges[v.major + '.' + v.minor])
    if (!rule) {
      out.limit('unsupported-core')
      continue
    }
    const [ts, node] = rule
    for (const [name, range] of Object.entries({ typescript: ts, rxjs: '^6.5.3 || ^7.4.0', node })) {
      const dependency = view.technologies.find((t) => t.id === name)?.[origin]
      const pins = ['.node-version', '.nvmrc']
        .map((n) => local(view.root, n))
        .filter((n) => view.texts.has(n))
      const file = pins.length === 1 ? pins[0] : undefined
      const pin =
        name === 'node' && origin === 'declaredVersion' && file ? view.texts.get(file)?.trim() : undefined
      const value = pin ?? (dependency?.state === 'known' ? dependency.value : undefined)
      const source = pin ? file : dependency?.source
      if (
        !value ||
        !source ||
        value.length > 40 ||
        !/^v?\d+\.\d+\.\d+$/.test(value) ||
        !semver.valid(value) ||
        semver.prerelease(value)
      ) {
        out.limit('unknown-' + name + '-' + origin)
        continue
      }
      const compatible = semver.satisfies(value, range)
      out.fact(source, 'compatibility-pair', {
        matrix: 1,
        core: v.version,
        name,
        origin,
        value,
        range,
        compatible
      })
      if (!compatible) out.finding('incompatible-' + name, 'risk')
      evaluated = true
    }
    for (const id of ['@angular/common', '@angular/compiler', '@angular/compiler-cli', '@angular/cli']) {
      const item = view.technologies.find((t) => t.id === id)?.[origin]
      if (item?.state === 'known')
        out.fact(item.source, 'angular-package', { id, origin, value: item.value }, 'configuration')
    }
  }
  if (evaluated) out.control('present', 'verified')
  else out.limit('insufficient-version-pairs')
}

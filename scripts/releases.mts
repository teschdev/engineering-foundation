// SPDX-License-Identifier: MPL-2.0
// Says when Angular, or the TypeScript the newest Angular needs, has a release EFT does not cover.
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const semver = createRequire(new URL('../packages/adapter-angular/package.json', import.meta.url))(
  'semver'
) as { satisfies: (version: string, range: string) => boolean }

type Release = Record<'off' | 'on', RegExp>
const { releases } = (await import(
  new URL('../packages/assessment/src/releases.ts', import.meta.url).href
)) as { releases: Record<'typescript' | 'angular', Release> }

export interface Published {
  /** The newest stable Angular. */
  readonly angular: string
  /** The TypeScript range its compiler accepts. */
  readonly range: string
  /** Every published TypeScript version. */
  readonly typescript: readonly string[]
}

const covered = (technology: keyof typeof releases, version: string): boolean =>
  releases[technology].off.test(version) || releases[technology].on.test(version)

export function uncovered({ angular, range, typescript }: Published): string[] {
  const needed = typescript.filter((v) => /^\d+\.\d+\.\d+$/.test(v) && semver.satisfies(v, range))
  const missing = needed.filter((v) => !covered('typescript', v))
  return [
    ...(covered('angular', angular) ? [] : [`Angular ${angular}`]),
    ...(needed.length ? [] : [`no TypeScript release satisfies ${range}`]),
    ...(missing.length ? [`TypeScript ${missing.at(-1)!}, which Angular ${angular} accepts`] : [])
  ]
}

async function registry<T>(path: string): Promise<T> {
  const response = await fetch('https://registry.npmjs.org/' + path, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw Error(`registry answered ${String(response.status)} for ${path}`)
  return (await response.json()) as T
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const compiler = await registry<{ version: string; peerDependencies: { typescript: string } }>(
    '@angular/compiler-cli/latest'
  )
  const typescript = await registry<{ versions: object; 'dist-tags': { latest: string } }>('typescript')
  const found = uncovered({
    angular: compiler.version,
    range: compiler.peerDependencies.typescript,
    typescript: Object.keys(typescript.versions)
  })
  console.log(`Newest Angular: ${compiler.version}. Newest TypeScript: ${typescript['dist-tags'].latest}.`)
  // TypeScript ahead of what Angular accepts is reported, not failed: TypeScript 7 is left for its own milestone.
  if (!covered('typescript', typescript['dist-tags'].latest))
    console.log('Not covered yet, and no Angular release asks for it: the newest TypeScript.')
  if (found.length) {
    console.error('Not covered by EFT:\n' + found.map((item) => '  ' + item).join('\n'))
    process.exitCode = 1
  }
}

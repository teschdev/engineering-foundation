// SPDX-License-Identifier: MPL-2.0
type Data = Record<string, unknown>
export function object(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {}
}

export const tools = [
  { id: 'eslint', name: 'ESLint', category: 'tool', dependency: 'eslint' },
  { id: 'vitest', name: 'Vitest', category: 'tool', dependency: 'vitest' },
  { id: 'nx', name: 'Nx', category: 'tool', dependency: 'nx', config: 'nx.json' }
]
export function declarations(manifest: Data, dependency: string): unknown[] {
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
    .map((key) => object(manifest[key]))
    .filter((section) => Object.hasOwn(section, dependency))
    .map((section) => section[dependency])
}

export function workspacePatterns(
  manifest: Data,
  pnpm: Data | undefined,
  issues: Set<string>
): string[][] | undefined {
  const npm = manifest.workspaces
  if (npm === undefined && !pnpm) return undefined
  const patterns = pnpm ? pnpm.packages : Array.isArray(npm) ? npm : object(npm).packages
  if (
    !Array.isArray(patterns) ||
    patterns.length > 128 ||
    patterns.some(
      (p: unknown) =>
        typeof p !== 'string' ||
        p.length > 256 ||
        !p
          .split('/')
          .every((part) => part === '*' || (/^@?[\w.-]+$/.test(part) && part !== '.' && part !== '..'))
    )
  ) {
    issues.add('unsupported-workspaces')
    return []
  }
  return patterns.map((p: string) => p.split('/'))
}

export function matches(patterns: string[][], path: string): boolean {
  const parts = path.split('/')
  return patterns.some(
    (pattern) =>
      pattern.length === parts.length && pattern.every((part, i) => part === '*' || part === parts[i])
  )
}

function pnpmVersion(reference: unknown): string | undefined {
  if (typeof reference !== 'string' || reference.length > 1024) return
  const [version, ...peers] = reference.split('(')
  const suffix = /^(?:@[\w.-]+\/)?[\w.-]+@\d{1,8}\.\d{1,8}\.\d{1,8}\)$/
  if (peers.every((peer) => suffix.test(peer))) return version
}

export function locked(
  files: ReadonlyMap<string, Data>,
  blocked: ReadonlySet<string>,
  path: string,
  dependency: string,
  issues: Set<string>
): { value: unknown; source: string } | undefined {
  const parts = path === '.' ? [] : path.split('/')
  // The nearest lock is authoritative even when unreadable or incomplete.
  for (let depth = parts.length; depth >= 0; depth--) {
    const prefix = depth ? parts.slice(0, depth).join('/') + '/' : ''
    const npmPath = prefix + 'package-lock.json'
    const pnpmPath = prefix + 'pnpm-lock.yaml'
    if (blocked.has(npmPath) || blocked.has(pnpmPath)) {
      issues.add('blocked-lock')
      return
    }
    const npm = files.get(npmPath)
    const pnpm = files.get(pnpmPath)
    if (!npm && !pnpm) continue
    if (npm && pnpm) {
      issues.add('ambiguous-lock')
      return
    }
    const relative = parts.slice(depth)
    if (npm) {
      if (npm.lockfileVersion !== 2 && npm.lockfileVersion !== 3) {
        issues.add('unsupported-lock')
        return
      }
      const packages = object(npm.packages)
      for (let i = relative.length; i >= 0; i--) {
        const key = [...relative.slice(0, i), 'node_modules', dependency].join('/')
        if (Object.hasOwn(packages, key)) {
          return { value: object(packages[key]).version, source: npmPath + '#packages/' + key }
        }
      }
    } else if (pnpm) {
      if (pnpm.lockfileVersion !== '9.0') {
        issues.add('unsupported-lock')
        return
      }
      const importers = object(pnpm.importers)
      const importer = relative.join('/') || '.'
      if (Object.hasOwn(importers, importer)) {
        const versions = declarations(object(importers[importer]), dependency).map(
          (entry) => object(entry).version
        )
        if (new Set(versions).size > 1) {
          issues.add('ambiguous-lock')
          return
        }
        if (versions.length)
          return {
            value: pnpmVersion(versions[0]),
            source: pnpmPath + '#importers/' + importer + '/' + dependency
          }
      }
    }
    issues.add('missing-lock-entry')
    return
  }
}
export { lint, unitTests, coverage } from './quality.js'
export { build } from './build.js'

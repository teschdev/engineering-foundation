// SPDX-License-Identifier: MPL-2.0
import type {
  Assurance,
  Availability,
  EvidenceType,
  FindingCategory,
  JsonObject,
  Technology
} from '@eft/contracts'

// A scoped projection of the passive inventory. No adapter receives an IO handle.
export interface View {
  readonly root: string
  readonly workspace: boolean
  readonly files: ReadonlyMap<string, Record<string, unknown>>
  readonly texts: ReadonlyMap<string, string>
  readonly blocked: ReadonlySet<string>
  readonly technologies: readonly Technology[]
  readonly owns: (path: string) => boolean
  /** The technologies of the deepest project that holds a path, whatever the scope. */
  readonly technologiesAt?: (path: string) => readonly Technology[]
}

/** Whether every version known for the project that holds a path is of this release. */
export function onRelease(view: View, path: string, id: string, release: RegExp): boolean {
  const found = view.technologiesAt?.(path).find((t) => t.id === id)
  const known = [found?.installedVersion, found?.resolvedVersion].flatMap((v) =>
    v?.state === 'known' ? [v.value] : []
  )
  return known.length > 0 && known.every((value) => release.test(value))
}

export interface Observer {
  fact(
    source: string,
    description: string,
    payload?: JsonObject,
    type?: EvidenceType,
    location?: string,
    observedAt?: string
  ): void
  limit(code: string): void
  finding(code: string, category: FindingCategory): void
  control(availability: Availability, assurance: Assurance): void
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value as Record<string, unknown>
}

export function local(root: string, name: string): string {
  return root === '.' ? name : root + '/' + name
}

// Lexical lookup only. The result is always used as a key in an existing map.
export function relative(from: string, ref: string): string | undefined {
  if (!ref || ref.length > 512 || !/^[@\w./-]+$/.test(ref) || ref.startsWith('/')) return
  const parts = from.split('/').slice(0, -1)
  for (const part of ref.split('/')) {
    if (part === '..') {
      if (!parts.pop()) return
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

export function structure(view: View, out: Observer): void {
  const groups = new Map<string, Set<string>>()
  for (const path of view.texts.keys()) {
    if (!view.owns(path) || !/\.[jt]s$/.test(path)) continue
    const parts = path.split('/')
    const filename = parts.pop()
    const group = parts.join('/')
    const roles = groups.get(group) ?? new Set<string>()
    const role = filename?.match(/\.(component|service|spec|module|directive|pipe|test)\.[jt]s$/)?.[1]
    if (role) roles.add(role)
    groups.set(group, roles)
  }
  const patterns = new Map<string, number>()
  for (const [folder, roles] of groups) {
    if (!roles.size) continue
    const pattern = [...roles].sort().join(',')
    patterns.set(pattern, (patterns.get(pattern) ?? 0) + 1)
    out.fact(folder || '.', 'observed-layout', { pattern })
  }
  if (![...patterns.values()].some((n) => n >= 2)) out.limit('no-repeated-layout')
  else out.fact(view.root, 'repeated-layout', { groups: groups.size, variants: patterns.size })
  const file = local(view.root, 'project.json')
  const declared = view.files.get(file)?.sourceRoot
  if (typeof declared === 'string' && relative('project.json', declared) === declared) {
    const observed = [...view.texts.keys()].some(
      (p) => view.owns(p) && p.startsWith(declared + '/') && /\.[jt]s$/.test(p)
    )
    out.fact(file, 'declared-source-layout', { observed }, 'static-analysis', 'sourceRoot')
    if (!observed) {
      out.limit('source-layout-unconfirmed')
      out.finding('source-root-unconfirmed', 'insufficient-evidence')
    } else out.control('present', 'configured')
  }
}

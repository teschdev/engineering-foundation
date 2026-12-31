// SPDX-License-Identifier: MPL-2.0
import type { Project, ProjectId, Technology, TechnologyVersion, Workspace, WorkspaceId } from '@eft/contracts'
import { snapshot, type Snapshot } from '@eft/infrastructure'
import { angular, angularProjects, hasAngularExecutor } from '@eft/adapter-angular'
import { typescript } from '@eft/adapter-typescript'
import { ecosystems } from './ecosystems.js'
import { declarations, locked, matches, tools, workspacePatterns } from '@eft/adapter-javascript'

const related = ['rxjs','@angular/cli','@angular/common','@angular/compiler','@angular/compiler-cli']
  .map(dependency => ({id:dependency,name:dependency,dependency,category:'dependency',config:undefined}))
const detectors = [angular, typescript, ...tools, ...related]
const names = ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'angular.json', 'project.json', 'nx.json', 'tsconfig.json']

export interface Discovery {
  readonly workspace?: Workspace
  readonly limitations: readonly string[]
}

function file(dir: string, name: string): string {
  return dir === '.' ? name : dir + '/' + name
}

const unreadLocks = { matches: (name: string): boolean => /^(yarn\.lock|bun\.lockb?)$/.test(name), skip: [] }
// Documents in formats that are not read, so that the report does not say they are missing.
const unreadDocuments = {
  matches: (name: string): boolean =>
    /^readme(?!.*\.([cm]?[jt]sx?|json)$)([._-][a-z0-9]+)*$/i.test(name) ||
    /(architecture|arquitetura)[^/]*\.(mdx|markdown|rst|adoc|asciidoc|txt|org|pdf|png|jpe?g|svg|drawio|html)$/i.test(name) ||
    /^(architecture|arquitetura)$/i.test(name),
  skip: []
}

const indexed = new WeakMap<Snapshot, Map<string, string[]>>()

// Marker file names directly inside one directory, in stable order.
function marked(data: Snapshot, dir: string): readonly string[] {
  let index = indexed.get(data)
  if (!index) {
    index = new Map()
    for (const path of [...data.markers].sort()) {
      const cut = path.lastIndexOf('/')
      const parent = cut < 0 ? '.' : path.slice(0, cut)
      const found = index.get(parent) ?? []
      found.push(path.slice(cut + 1))
      index.set(parent, found)
    }
    indexed.set(data, index)
  }
  return index.get(dir) ?? []
}

function version(value: unknown, source: string, issues: Set<string>, range = false): TechnologyVersion {
  const exact = /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-(?:alpha|beta|rc|next)(?:\.\d{1,8})?)?$/
  const declared = /^(?:[~^]|[<>]=?)?\d{1,8}(?:\.(?:\d{1,8}|x)){0,2}$/
  if (typeof value === 'string' && (exact.test(value) || (range && declared.test(value)))) {
    return { state: 'known', value, source }
  }
  issues.add('unsupported-version')
  return { state: 'unknown', source }
}

function nearest(data: Snapshot, dir: string, path: string): string {
  const parts = dir === '.' ? [] : dir.split('/')
  while (parts.length) {
    const candidate = file(parts.join('/'), path)
    if (data.files.has(candidate) || data.blocked.has(candidate)) return candidate
    parts.pop()
  }
  return path
}

function technologies(data: Snapshot, dir: string, angularSource: string | undefined,
  issues: Set<string>): Technology[] {
  const { files, blocked } = data
  const result: Technology[] = []
  const manifest = file(dir, 'package.json')
  if (files.has(manifest)) {
    const unknown = { state: 'unknown' } as const
    result.push({ id: 'javascript', name: 'JavaScript', category: 'ecosystem', source: manifest,
      declaredVersion: unknown, resolvedVersion: unknown, installedVersion: unknown })
  }
  for (const detector of detectors) {
    const { dependency, id, category, name } = detector
    const config = detector.config && file(dir, detector.config)
    const signal = detector === angular && angularSource ? angularSource :
      config && files.has(config) ? config : undefined
    let owner = dir
    let values = declarations(files.get(manifest) ?? {}, dependency)
    if (!values.length && (signal || (angularSource && (detector === typescript || related.some(item => item.id === id)))) && dir !== '.' && !blocked.has(manifest)) {
      const shared = declarations(files.get('package.json') ?? {}, dependency)
      if (shared.length) {
        owner = '.'
        values = shared
      }
    }
    if (!values.length && !signal) continue
    const source = file(owner, 'package.json')
    let declaredVersion: TechnologyVersion = { state: 'unknown' }
    if (new Set(values).size > 1) issues.add('ambiguous-declaration')
    else if (values.length) declaredVersion = version(values[0], source, issues, true)
    const resolution = locked(files, blocked, owner, dependency, issues)
    const path = 'node_modules/' + dependency + '/package.json'
    const installed = nearest(data, dir, path)
    const pkg = files.get(installed)
    if (pkg && pkg.name !== dependency) issues.add('installed-name-mismatch')
    result.push({ id, name, category, source: signal ?? source, declaredVersion,
      resolvedVersion: resolution ? version(resolution.value, resolution.source, issues) : { state: 'unknown' },
      installedVersion: pkg?.name === dependency ? version(pkg.version, installed, issues) : { state: 'unknown' } })
  }
  for (const ecosystem of ecosystems) {
    const source = marked(data, dir).find(ecosystem.matches)
    if (!source) continue
    const unknown = { state: 'unknown' } as const
    result.push({ id: ecosystem.id, name: ecosystem.name, category: 'ecosystem', source: file(dir, source),
      declaredVersion: unknown, resolvedVersion: unknown, installedVersion: unknown })
  }
  return result.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

interface Candidate {
  name: string
  kind: string
  source: string
}

export function discover(root: string): Discovery {
  return identify(inventory(root, false))
}

/** Packages a rule needs. Their installed manifest is read to know whether the rule can be added. */
export const rulePackages = ['@eslint-community/eslint-plugin-eslint-comments'] as const

export function inventory(root: string, audit = true): Snapshot {
  // Lock files that are not read are still recorded as present; they are no ecosystem of their own.
  return snapshot(root, names, [...detectors.map(d => d.dependency), ...rulePackages], audit, [...ecosystems, unreadLocks, unreadDocuments])
}

export function identify(data: Snapshot): Discovery {
  const { files, directories, issues } = data
  const limitations = new Set(issues)
  const projects: Project[] = []
  const candidates = new Map<string, Candidate>()
  const patterns = data.blocked.has('pnpm-workspace.yaml') ? [] : workspacePatterns(files.get('package.json') ?? {}, files.get('pnpm-workspace.yaml'), limitations)
  for (const [path, config] of files) {
    if (path !== 'angular.json' && !path.endsWith('/angular.json')) continue
    const base = path.slice(0, -'angular.json'.length)
    for (const entry of angularProjects(config, limitations)) {
      const dir = entry.root === '.' ? base.slice(0, -1) || '.' : base + entry.root.replace(/^\.\//, '')
      if (!directories.has(dir)) {
        limitations.add('unavailable-project-root')
        continue
      }
      if (candidates.has(dir)) {
        limitations.add('ambiguous-project')
        candidates.set(dir, { name: dir, kind: 'unknown', source: path })
      } else candidates.set(dir, { ...entry, source: path })
    }
  }

  const markerOnly: Project[] = []
  for (const dir of [...directories].sort()) {
    const candidate = candidates.get(dir)
    const manifest = files.get(file(dir, 'package.json'))
    const nx = files.get(file(dir, 'project.json'))
    const ts = files.get(file(dir, 'tsconfig.json'))
    if (ts && ('extends' in ts || 'compilerOptions' in ts && ts.compilerOptions &&
      typeof ts.compilerOptions === 'object' && 'plugins' in ts.compilerOptions)) {
      limitations.add('unresolved-ts-config')
    }
    const container = files.has(file(dir, 'angular.json')) || files.has(file(dir, 'nx.json')) ||
      (dir === '.' && patterns !== undefined)
    const script = !!candidate || !!nx || !(container || (!manifest && !ts) ||
      (patterns && dir !== '.' && !matches(patterns, dir)))
    // A marker never turns a root container or an excluded JavaScript package into a project.
    const reserved = !!manifest || !!ts || files.has(file(dir, 'angular.json')) || files.has(file(dir, 'nx.json')) ||
      (dir === '.' && files.has('pnpm-workspace.yaml'))
    const marker = reserved ? undefined
      : marked(data, dir).find((name) => ecosystems.some((ecosystem) => ecosystem.matches(name)))
    if (!script && !marker) continue
    let kind = candidate?.kind ?? 'unknown'
    if (nx?.projectType === 'application' || nx?.projectType === 'library') {
      if (candidate && kind !== nx.projectType) {
        limitations.add('ambiguous-project')
        kind = 'unknown'
      } else kind = nx.projectType
    }
    const label = candidate?.name ?? nx?.name ?? manifest?.name
    const name = typeof label === 'string' && /^(@[\w.-]+\/)?[\w.-]{1,100}$/.test(label) ? label : dir
    const source = candidate?.source ?? file(dir, nx ? 'project.json' : manifest ? 'package.json' : ts ? 'tsconfig.json' : marker ?? 'tsconfig.json')
    const angularSource = candidate?.source ?? (nx && hasAngularExecutor(nx) ? source : undefined)
    const project: Project = { id: ('project:' + dir) as ProjectId, name, kind, relativePath: dir,
      relationships: [], metadata: { source }, technologies: technologies(data, dir, angularSource, limitations) }
    if (script) projects.push(project)
    else markerOnly.push(project)
  }
  // Presence-only projects must not push an assessable workspace over the project limit.
  const dropped = projects.length + markerOnly.length > 128 && markerOnly.length > 0
  if (dropped) limitations.add('ecosystem-project-limit')
  else projects.push(...markerOnly)
  projects.sort((a, b) => a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0)
  const technologiesFound = technologies(data, '.', undefined, limitations)
  if (!projects.length && !dropped && !technologiesFound.length && !patterns) {
    limitations.add('unrecognized-workspace')
    return { limitations: [...limitations].sort() }
  }
  return { workspace: { id: 'workspace:.' as WorkspaceId, name: 'workspace', location: '.',
    projects, technologies: technologiesFound }, limitations: [...limitations].sort() }
}

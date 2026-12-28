// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'
import { record, relative, local, type View, type Observer } from '@eft/adapter-repository'
import { resolveConfig } from './config.js'

export interface Edge {
  from: string
  to?: string
  /** A package, a Node module or an asset: nothing that could import back. */
  external?: boolean
  /** Written as `require`, which import restrictions do not cover. */
  required?: boolean
  specifier: string
  kind: 'value' | 'type' | 'dynamic'
  line: number
}
export interface Graph {
  nodes: string[]
  edges: Edge[]
  issues: Set<string>
}

export function source(path: string, text: string): ts.SourceFile | undefined {
  try {
    const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false)
    if ('parseDiagnostics' in file && Array.isArray(file.parseDiagnostics) && !file.parseDiagnostics.length)
      return file
  } catch {
    return
  }
}

// The Node modules, listed here because an adapter may not import from Node.
const builtins = new Set(
  (
    'assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel ' +
    'dns domain events fs http http2 https inspector module net os path perf_hooks process punycode ' +
    'querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi ' +
    'worker_threads zlib'
  ).split(' ')
)
const asset = /\.(json|css|scss|sass|less|svg|png|jpe?g|gif|webp|html|md|txt|graphql|ya?ml)$/i
const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']
const packageOf = (spec: string): string =>
  spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/')

/** A dependency given by a place on disk or in the workspace is code of the project, not a package. */
const linked = /^(file|link|workspace|portal):|^\.|^\//
const installed = /(^|\/)node_modules\//

/** The packages the manifests declare, and the names that are code of the project. */
function packages(view: View): { declared: Set<string>; own: Set<string> } {
  const declared = new Set<string>()
  const own = new Set<string>()
  const aliased: [string, string][] = []
  for (const [path, doc] of view.files) {
    if (!/(^|\/)package\.json$/.test(path) || installed.test(path)) continue
    // Also a sibling package: a cycle through it cannot be followed, so it is not an outside one.
    if (typeof doc.name === 'string') own.add(doc.name)
    for (const section of sections)
      for (const [name, version] of Object.entries(record(doc[section]))) {
        declared.add(name)
        if (typeof version === 'string' && linked.test(version)) own.add(name)
        if (typeof version === 'string' && version.startsWith('npm:'))
          aliased.push([name, version.slice(4, version.lastIndexOf('@'))])
        // Types declared for a package tell that the package is used, also when it comes with another.
        if (name.startsWith('@types/')) declared.add(name.slice(7).replace(/^(.+)__/, '@$1/'))
      }
  }
  for (const [name, target] of aliased) if (own.has(target)) own.add(name)
  return { declared, own }
}

const configFile = /(^|\/)(tsconfig[\w.-]*|jsconfig[\w.-]*)\.json$/

/**
 * What any configuration of the project, read for resolution or not, lets a bare name stand for:
 * the folders such a name may start from, and the alias patterns. Without one, a bare name is a package.
 */
function shortcuts(view: View): { bases: Set<string>; patterns: string[] } {
  const bases = new Set<string>()
  const patterns: string[] = []
  const join = (dir: string, ref: string): string | undefined => relative(dir + '_', ref)
  for (const path of new Set([...view.files.keys(), ...view.texts.keys()])) {
    if (!configFile.test(path) || installed.test(path)) continue
    const dir = path.slice(0, path.lastIndexOf('/') + 1)
    const text = view.texts.get(path)
    const doc = view.files.get(path) ?? (text === undefined ? undefined : parsed(path, text))
    const options = record(doc?.compilerOptions)
    const aliases = Object.entries(record(options.paths))
    const base = typeof options.baseUrl === 'string' ? join(dir, options.baseUrl) : undefined
    if (base !== undefined) bases.add(base)
    // A configuration that was not parsed, or one with aliases, may start names beside it.
    if (aliases.length || !doc) {
      const beside = dir.slice(0, -1)
      bases.add(beside)
      bases.add(beside ? beside + '/src' : 'src')
    }
    for (const [pattern, targets] of aliases) {
      // A pattern that matches everything says where to look, not which names are local.
      if (pattern !== '*') patterns.push(pattern)
      else if (Array.isArray(targets))
        for (const target of targets) {
          const folder =
            typeof target === 'string' ? join(base ? base + '/' : dir, target.replaceAll('*', '.')) : undefined
          if (folder !== undefined && !installed.test(folder + '/')) bases.add(folder)
        }
    }
  }
  return { bases, patterns }
}

/** A configuration kept as text, comments and all. */
function parsed(path: string, text: string): Record<string, unknown> | undefined {
  const { config } = ts.parseConfigFileTextToJson(path, text)
  return config ? record(config) : undefined
}

/** The bare names that would reach a source file from one of those folders. */
function localNames(view: View, bases: ReadonlySet<string>): Set<string> {
  const names = new Set<string>()
  if (!bases.size) return names
  for (const path of view.texts.keys()) {
    if (!/\.[cm]?[jt]sx?$/.test(path) || /\.d\.[cm]?ts$/.test(path)) continue
    if (installed.test(path) || /(^|\/)__mocks__\//.test(path)) continue
    const stem = path.replace(/\.[cm]?[jt]sx?$/, '')
    for (const base of bases) {
      if (base && !stem.startsWith(base + '/')) continue
      const name = base ? stem.slice(base.length + 1) : stem
      names.add(name)
      if (name.endsWith('/index')) names.add(name.slice(0, -6))
    }
  }
  return names
}

export function graph(view: View): Graph {
  const { declared, own } = packages(view)
  const { bases, patterns } = shortcuts(view)
  const reachable = localNames(view, bases)
  const nodes: string[] = []
  const edges: Edge[] = []
  const issues = new Set<string>()
  const config = resolveConfig(view, local(view.root, 'tsconfig.json'), 'compilerOptions')
  const aliases = config.options.get('paths')
  const paths = Object.entries(record(aliases?.value))
  if (paths.length > 128) issues.add('alias-limit')
  const base = config.options.get('baseUrl')
  const multipleConfigs =
    [...view.files.keys()].filter((p) => view.owns(p) && /(^|\/)tsconfig[\w.-]*\.json$/.test(p)).length > 1
  const fileNamed = (target: string): boolean =>
    [...view.texts.keys()].some((p) => p.startsWith(target + '.') && /\.[cm]?[jt]sx?$/.test(p))
  function external(from: string, spec: string): boolean {
    if (/^\.\.?(\/|$)/.test(spec)) {
      if (!asset.test(spec)) return false
      const target = relative(from, spec)
      // Something on disk under that name that was not followed may be code.
      return target !== undefined && !view.blocked.has(target) && !fileNamed(target)
    }
    if (spec.startsWith('node:')) return true
    // An alias or a base folder, in a configuration read or not, may put local code behind a bare name.
    const aliased = patterns.some((pattern) => {
      const [prefix = '', suffix] = pattern.split('*')
      return suffix === undefined ? spec === pattern : spec.startsWith(prefix) && spec.endsWith(suffix)
    })
    const name = spec.replace(/\.[cm]?jsx?$/, '')
    if (aliased || reachable.has(spec) || reachable.has(name) || own.has(packageOf(spec))) return false
    return builtins.has(packageOf(spec)) || declared.has(packageOf(spec))
  }
  function resolve(from: string, spec: string): string | undefined {
    let path = /^\.\.?\//.test(spec) ? relative(from, spec) : undefined
    if (
      !path &&
      !multipleConfigs &&
      aliases &&
      !config.issues.length &&
      !base &&
      paths.length <= 128 &&
      !spec.startsWith('.')
    ) {
      const matches: string[] = []
      for (const [pattern, values] of paths) {
        const [prefix, suffix, ...extra] = pattern.split('*')
        if (
          prefix === undefined ||
          pattern.length > 512 ||
          extra.length ||
          !(suffix === undefined ? spec === pattern : spec.startsWith(prefix) && spec.endsWith(suffix))
        )
          continue
        if (
          !Array.isArray(values) ||
          values.length !== 1 ||
          typeof values[0] !== 'string' ||
          values[0].length > 512
        )
          return
        const target = relative(
          aliases.source,
          values[0].replace('*', spec.slice(prefix.length, spec.length - (suffix?.length ?? 0)))
        )
        if (target) matches.push(target)
      }
      if (matches.length === 1) path = matches[0]
    }
    if (!path) return
    const candidates = [
      path,
      path + '.ts',
      path + '.tsx',
      path + '.js',
      path + '/index.ts',
      path + '/index.js'
    ]
    if (path.endsWith('.js')) candidates.push(path.slice(0, -3) + '.ts')
    if (candidates.some((p) => view.blocked.has(p))) return
    const among = (list: string[]): string[] =>
      list.filter((p) => view.texts.has(p) && /\.[cm]?[jt]sx?$/.test(p))
    let found = among(candidates)
    // A folder whose manifest names another entry is not followed through its index.
    if (found[0]?.startsWith(path + '/index.') && record(view.files.get(path + '/package.json')).main) return
    // Tried only when the usual names give nothing, so that they never make a resolution ambiguous.
    if (!found.length) found = among([path + '.cjs', path + '.mjs', path + '.jsx'])
    return found.length === 1 ? found[0] : undefined
  }
  for (const [from, text] of view.texts) {
    if (!view.owns(from) || !/\.[cm]?[jt]sx?$/.test(from)) continue
    if (nodes.length >= 1024 || edges.length >= 8192) {
      issues.add('graph-limit')
      break
    }
    const file = source(from, text)
    if (!file) {
      issues.add('invalid-source')
      continue
    }
    nodes.push(from)
    if (file.referencedFiles.length || file.typeReferenceDirectives.length)
      issues.add('unsupported-reference')
    function add(node: ts.Node | undefined, kind: Edge['kind'], required = false): void {
      if (!node || !ts.isStringLiteralLike(node) || node.text.length > 512 || !file) {
        issues.add('computed-import')
        return
      }
      const to = resolve(from, node.text)
      const outside = !to && external(from, node.text)
      if (!outside && (!to || !view.owns(to))) issues.add('unresolved-import')
      edges.push({
        from,
        kind,
        specifier: node.text,
        ...(to ? { to } : {}),
        ...(outside ? { external: true } : {}),
        ...(required ? { required: true } : {}),
        line: file.getLineAndCharacterOfPosition(node.pos).line + 1
      })
    }
    const stack: ts.Node[] = [file]
    while (stack.length) {
      if (edges.length >= 8192) {
        issues.add('graph-limit')
        break
      }
      const n = stack.pop()
      if (!n) break
      if (ts.isImportDeclaration(n)) {
        const clause = n.importClause
        const named = clause?.namedBindings
        const types =
          clause?.isTypeOnly ||
          (!clause?.name &&
            named &&
            ts.isNamedImports(named) &&
            named.elements.length > 0 &&
            named.elements.every((e) => e.isTypeOnly))
        add(n.moduleSpecifier, types ? 'type' : 'value')
      } else if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
        const c = n.exportClause
        add(
          n.moduleSpecifier,
          n.isTypeOnly ||
            (c && ts.isNamedExports(c) && c.elements.length > 0 && c.elements.every((e) => e.isTypeOnly))
            ? 'type'
            : 'value'
        )
      } else if (ts.isCallExpression(n)) {
        if (n.expression.kind === ts.SyntaxKind.ImportKeyword) add(n.arguments[0], 'dynamic')
        if (ts.isIdentifier(n.expression) && n.expression.text === 'require')
          add(n.arguments[0], 'value', true)
      } else if (ts.isImportEqualsDeclaration(n) || ts.isImportTypeNode(n)) issues.add('unsupported-import')
      ts.forEachChild(n, (child) => {
        stack.push(child)
      })
    }
  }
  return { nodes, edges, issues }
}

// Tarjan components, followed by a witness path inside each cyclic component.
function cycles(nodes: string[], edges: Edge[]): string[][] {
  const adjacency = new Map(nodes.map((n) => [n, new Set<string>()]))
  for (const { from, to } of edges) if (to && adjacency.has(to)) adjacency.get(from)?.add(to)
  const index = new Map<string, number>(),
    low = new Map<string, number>(),
    active = new Set<string>()
  const stack: string[] = [],
    result: string[][] = []
  function visit(node: string): void {
    const id = index.size
    index.set(node, id)
    low.set(node, id)
    stack.push(node)
    active.add(node)
    for (const next of adjacency.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next)
        low.set(node, Math.min(low.get(node) ?? id, low.get(next) ?? id))
      } else if (active.has(next)) low.set(node, Math.min(low.get(node) ?? id, index.get(next) ?? id))
    }
    if (low.get(node) !== id) return
    const component = new Set<string>()
    while (stack.length) {
      const item = stack.pop()
      if (!item) break
      component.add(item)
      active.delete(item)
      if (item === node) break
    }
    if (component.size === 1 && !adjacency.get(node)?.has(node)) return
    const seen = new Set<string>()
    const path = [node]
    function witness(current: string): boolean {
      seen.add(current)
      for (const next of adjacency.get(current) ?? []) {
        if (!component.has(next)) continue
        path.push(next)
        if (next === node || (!seen.has(next) && witness(next))) return true
        path.pop()
      }
      return false
    }
    if (witness(node)) result.push(path)
  }
  for (const n of nodes) if (!index.has(n)) visit(n)
  return result
}

/** FNV-1a: enough to tell that the graph changed, not a proof against someone forging it. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

// Evidence kept for one capability, less the coverage entry.
const listed = 254

export function circular(view: View, out: Observer): void {
  const { nodes, edges, issues } = graph(view)
  for (const issue of issues) out.limit(issue)
  if (!nodes.length) {
    out.limit('no-sources')
    return
  }
  const found = new Map<string, { kind: string; path: string[] }>()
  for (const kind of ['value', 'type', 'combined'] as const) {
    for (const path of cycles(
      nodes,
      edges.filter((e) => kind === 'combined' || (kind === 'type') === (e.kind === 'type'))
    )) {
      const key = JSON.stringify(path)
      if (!found.has(key)) found.set(key, { kind, path })
    }
  }
  // The imports that could close a cycle. The digest shows a change also in what is not listed.
  const followed = edges.filter((e) => !e.external)
  const digest = fingerprint(
    JSON.stringify([nodes.toSorted(), followed.map((e) => [e.from, e.to ?? null, e.kind]).sort()])
  )
  out.fact(view.root, 'graph-coverage', {
    files: nodes.length,
    edges: followed.length,
    unresolved: followed.filter((e) => !e.to).length,
    external: edges.length - followed.length,
    digest
  })
  for (const cycle of found.values()) {
    out.fact(view.root, 'cycle', cycle)
    out.finding('dependency-cycle', 'risk')
  }
  // What decides is above; the listing takes only the room that is left, unresolved imports first.
  let room = listed - found.size
  const list = (edge: Edge): void => {
    if (room-- > 0)
      out.fact(
        edge.from,
        'import',
        { kind: edge.kind, target: edge.to ?? null },
        'static-analysis',
        'line ' + edge.line
      )
  }
  followed.filter((e) => !e.to).forEach(list)
  for (const path of nodes) if (room-- > 0) out.fact(path, 'source')
  followed.filter((e) => e.to).forEach(list)
  out.control('unknown', 'verified')
}

export function boundaries(view: View, out: Observer): void {
  const file = local(view.root, '.eslintrc.json')
  const doc = view.files.get(file)
  const rules = record(doc?.rules)
  const rule = rules['no-restricted-imports']
  if (
    rules['@nx/enforce-module-boundaries'] !== undefined ||
    view.files.has(local(view.root, '.dependency-cruiser.json'))
  ) {
    out.fact(view.root, 'boundary-tool-declaration', {}, 'configuration')
    out.limit('unsupported-constraint')
  }
  if (
    !Array.isArray(rule) ||
    ![1, 2, 'warn', 'error'].includes(rule[0]) ||
    doc?.extends ||
    doc?.overrides ||
    doc?.ignorePatterns
  ) {
    out.limit('no-resolved-restriction')
    return
  }
  const paths: unknown[] = rule.slice(1)
  if (!paths.length || paths.length > 256 || !paths.every((p) => typeof p === 'string')) {
    out.limit('unsupported-restriction')
    return
  }
  out.fact(
    file,
    'literal-import-restrictions',
    { count: paths.length },
    'configuration',
    'rules.no-restricted-imports'
  )
  const { edges, issues } = graph(view)
  for (const issue of issues) out.limit(issue)
  for (const edge of edges.filter((e) => !e.required)) {
    if (edge.kind !== 'dynamic' && paths.includes(edge.specifier)) {
      out.fact(edge.from, 'restricted-import', { ruleSource: file }, 'static-analysis', 'line ' + edge.line)
      out.finding('declared-restriction-match', 'risk')
    }
  }
  out.control(
    'present',
    edges.some((e) => !e.required && paths.includes(e.specifier) && e.kind !== 'dynamic')
      ? 'verified'
      : 'configured'
  )
}

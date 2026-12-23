// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'
import { record, relative, local, type View, type Observer } from '@eft/adapter-repository'
import { resolveConfig } from './config.js'

export interface Edge {
  from: string
  to?: string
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

export function graph(view: View): Graph {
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
    const found = candidates.filter((p) => view.texts.has(p) && /\.[cm]?[jt]sx?$/.test(p))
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
    function add(node: ts.Node | undefined, kind: Edge['kind']): void {
      if (!node || !ts.isStringLiteralLike(node) || node.text.length > 512 || !file) {
        issues.add('computed-import')
        return
      }
      const to = resolve(from, node.text)
      if (!to || !view.owns(to)) issues.add('unresolved-import')
      edges.push({
        from,
        kind,
        specifier: node.text,
        ...(to ? { to } : {}),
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
          issues.add('commonjs-unresolved')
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

export function circular(view: View, out: Observer): void {
  const { nodes, edges, issues } = graph(view)
  for (const issue of issues) out.limit(issue)
  if (!nodes.length) {
    out.limit('no-sources')
    return
  }
  out.fact(view.root, 'graph-coverage', {
    files: nodes.length,
    edges: edges.length,
    unresolved: edges.filter((e) => !e.to).length
  })
  const witnesses = new Set<string>()
  for (const kind of ['value', 'type', 'combined'] as const) {
    for (const path of cycles(
      nodes,
      edges.filter((e) => kind === 'combined' || (kind === 'type') === (e.kind === 'type'))
    )) {
      const key = JSON.stringify(path)
      if (witnesses.has(key)) continue
      witnesses.add(key)
      out.fact(view.root, 'cycle', { kind, path })
      out.finding('dependency-cycle', 'risk')
    }
  }
  for (const path of nodes) out.fact(path, 'source')
  for (const edge of edges)
    out.fact(
      edge.from,
      'import',
      { kind: edge.kind, target: edge.to ?? null },
      'static-analysis',
      'line ' + edge.line
    )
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
  for (const edge of edges) {
    if (edge.kind !== 'dynamic' && paths.includes(edge.specifier)) {
      out.fact(edge.from, 'restricted-import', { ruleSource: file }, 'static-analysis', 'line ' + edge.line)
      out.finding('declared-restriction-match', 'risk')
    }
  }
  out.control(
    'present',
    edges.some((e) => paths.includes(e.specifier) && e.kind !== 'dynamic') ? 'verified' : 'configured'
  )
}

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import ts from 'typescript'

const contracts = '@eft/contracts'
const repository = '@eft/adapter-repository'
const adapters = ['@eft/adapter-javascript', '@eft/adapter-angular', '@eft/adapter-typescript']
const discovery = [contracts, '@eft/infrastructure', ...adapters]
const rules: Record<string, string[]> = {
  cli: ['@eft/reporting', '@eft/application', 'node:util', 'node:path', 'node:fs', 'node:process'],
  reporting: [contracts, '@eft/application', 'ajv/dist/2020.js'],
  application: [contracts, '@eft/assessment', '@eft/discovery'],
  contracts: [], core: [contracts],
  infrastructure: ['node:fs', 'node:path', 'yaml', 'jsonc-parser'],
  discovery, 'adapter-repository': [contracts],
  'adapter-javascript': [repository], 'adapter-typescript': [repository, 'typescript'],
  'adapter-angular': [repository, 'semver'],
  // Only apply imports the writing modules, and only the separate command imports apply.
  apply: ['node:path', '@eft/core', '@eft/assessment', '@eft/infrastructure/install', '@eft/infrastructure/journal', '@eft/infrastructure/writer'],
  'apply-cli': ['@eft/apply', '@eft/assessment', '@eft/core', '@eft/sandbox', 'jsonc-parser', 'node:fs', 'node:util', 'node:path', 'node:readline/promises'],
  // The only package that starts a process: bubblewrap, around the build of a project.
  sandbox: ['node:child_process', 'node:fs', 'node:os', 'node:path'],
  // The installed command: one literal import for each side, so neither loads the other.
  launch: ['@eft/cli', '@eft/cli/bin', '@eft/apply-cli', '@eft/apply-cli/setup', 'node:fs'],
  assessment: [...discovery, repository, '@eft/core', '@eft/discovery', 'ajv/dist/2020.js']
}
const violations: string[] = []

const imports = new Map<string, Set<string>>()

function checkSource(file: string, root: string, pkg: string): void {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  function check(node: ts.Node): void {
    const name = ts.isStringLiteralLike(node) ? node.text : undefined
    if (pkg === 'reporting' && name === '@eft/application' && !(ts.isImportDeclaration(node.parent) && node.parent.importClause?.isTypeOnly)) violations.push(file + ': application types only')
    if (name && rules[pkg]?.includes(name)) return
    if (name && /^\.{1,2}\//.test(name) && !/[\\%?#]/.test(name)) {
      const target = resolve(dirname(file), name)
      if (target.startsWith(root + sep) && !target.includes(sep + 'node_modules' + sep)) {
        const resolved = ts.resolveModuleName(name, file, { moduleResolution: ts.ModuleResolutionKind.NodeNext }, ts.sys)
        const dependency = resolved.resolvedModule?.resolvedFileName
        if (dependency) {
          const edges = imports.get(file) ?? new Set<string>()
          edges.add(dependency)
          imports.set(file, edges)
        }
        return
      }
    }
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    violations.push(`${file}:${line + 1}: forbidden dependency ${name ?? '<computed>'}`)
  }

  function visit(node: ts.Node): void {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) check(node.moduleSpecifier)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      check(node.argument.literal)
    } else if (ts.isExternalModuleReference(node)) {
      check(node.expression)
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      check(node.arguments[0] ?? node)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  for (const ref of [...source.referencedFiles, ...source.typeReferenceDirectives]) {
    if (['infrastructure','cli'].includes(pkg) && ref.fileName === 'node') continue
    violations.push(`${file}: forbidden reference ${ref.fileName}`)
  }
}

function scan(directory: string, root: string, pkg: string): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name)
    if (entry.isSymbolicLink()) violations.push(`unexpected link: ${file}`)
    else if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') scan(file, root, pkg)
    } else if (file.endsWith('.ts')) checkSource(file, root, pkg)
    else if (/\.[cm]?[jt]sx?$/i.test(file)) violations.push(`unsupported source: ${file}`)
  }
}

for (const pkg of Object.keys(rules)) {
  const root = resolve('packages', pkg)
  const core = pkg === 'core'
  const file = resolve(root, 'package.json')
  const manifest: Record<string, Record<string, string>> = JSON.parse(readFileSync(file, 'utf8'))
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const name of Object.keys(manifest[field] ?? {})) {
      if (pkg === 'adapter-angular' && name === '@types/semver' && field === 'devDependencies') continue
      const entry = name === 'ajv' ? 'ajv/dist/2020.js' : name
      // apply may name the infrastructure package, but only its two writing subpaths are importable.
      const subpaths = pkg === 'apply' && name === '@eft/infrastructure'
      if (field !== 'dependencies' || !(subpaths || rules[pkg]?.includes(entry)) ||
          (name.startsWith('@eft/') && manifest[field]?.[name] !== 'workspace:*')) {
        violations.push(`${file}: forbidden dependency ${name}`)
      }
    }
  }
  if (core && manifest.dependencies?.[contracts] !== 'workspace:*') {
    violations.push(`${file}: expected workspace dependency on ${contracts}`)
  }
  readFileSync(resolve(root, 'src/index.ts'))
  scan(root, root, pkg)
}
const visiting = new Set<string>()
const visited = new Set<string>()
function checkCycles(file: string): void {
  if (visited.has(file)) return
  if (visiting.has(file)) {
    const pkg = file.slice(resolve('packages').length + 1).split(sep)[0]
    violations.push(pkg + ' import cycle: ' + [...visiting, file].join(' -> '))
    return
  }
  visiting.add(file)
  for (const dependency of imports.get(file) ?? []) checkCycles(dependency)
  visiting.delete(file)
  visited.add(file)
}
for (const file of imports.keys()) checkCycles(file)

if (violations.length) {
  console.error(violations.sort().join('\n'))
  process.exitCode = 1
}

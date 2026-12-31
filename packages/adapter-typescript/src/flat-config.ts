// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'

type Style = 'esm' | 'commonjs'
const array = (node: ts.Expression): number | null =>
  ts.isArrayLiteralExpression(node) ? node.getStart() + 1 : null

/** Where the exported list of configurations starts, for the layouts that are recognized. */
function list(expression: ts.Expression, imported: ReadonlyMap<string, string>): number | null {
  if (ts.isArrayLiteralExpression(expression)) return array(expression)
  if (!ts.isCallExpression(expression)) return null
  const callee = expression.expression
  // `defineConfig` of ESLint, or `config` of typescript-eslint: both take lists among their arguments.
  const known =
    (ts.isIdentifier(callee) && imported.get(callee.text) === 'eslint/config#defineConfig') ||
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'config' &&
      ts.isIdentifier(callee.expression) &&
      imported.get(callee.expression.text) === 'typescript-eslint')
  const open = expression.getChildren().find((child) => child.kind === ts.SyntaxKind.OpenParenToken)
  if (!known || !open) return null
  // Inside the list it is given, when it is given one, and otherwise as its first argument.
  const first = expression.arguments[0]
  return (first && array(first)) ?? open.getEnd()
}

/** The module a `require` call names. */
function required(node: ts.Expression): string | null {
  const [name] = ts.isCallExpression(node) ? node.arguments : []
  return ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'require' &&
    name &&
    ts.isStringLiteral(name)
    ? name.text
    : null
}

/** What each local name stands for: a module, or `module#name` for one name of it. */
function imports(source: ts.SourceFile): Map<string, string> {
  const found = new Map<string, string>()
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const from = statement.moduleSpecifier.text
      const clause = statement.importClause
      if (clause?.name) found.set(clause.name.text, from)
      const bindings = clause?.namedBindings
      if (bindings && ts.isNamespaceImport(bindings)) found.set(bindings.name.text, from)
      else if (bindings)
        for (const element of bindings.elements)
          found.set(element.name.text, `${from}#${(element.propertyName ?? element.name).getText()}`)
    }
    if (!ts.isVariableStatement(statement)) continue
    for (const { name, initializer } of statement.declarationList.declarations) {
      const from = initializer && required(initializer)
      if (!from) continue
      if (ts.isIdentifier(name)) found.set(name.text, from)
      else if (ts.isObjectBindingPattern(name))
        for (const element of name.elements)
          if (ts.isIdentifier(element.name))
            found.set(element.name.text, `${from}#${(element.propertyName ?? element.name).getText()}`)
    }
  }
  return found
}

/** The value of each `export default`, or of each `module.exports =`. */
function exported(source: ts.SourceFile, style: Style): ts.Expression[] {
  return source.statements.flatMap((statement) => {
    if (style === 'esm')
      return ts.isExportAssignment(statement) && !statement.isExportEquals ? [statement.expression] : []
    const value = ts.isExpressionStatement(statement) ? statement.expression : null
    return value &&
      ts.isBinaryExpression(value) &&
      value.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      value.left.getText() === 'module.exports'
      ? [value.right]
      : []
  })
}

/**
 * The two places where a configuration can load one more list: before its first statement, and
 * first in what it exports. Null for anything else, which stays with a person. The file is parsed,
 * never run.
 */
export function flatConfig(
  text: string,
  style: Style
): { style: Style; importAt: number; spreadAt: number } | null {
  if (text.length > 262144) return null
  const name = style === 'esm' ? 'eslint.config.mjs' : 'eslint.config.cjs'
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const broken = (source as unknown as { parseDiagnostics: readonly unknown[] }).parseDiagnostics
  if (broken.length) return null
  // A name already in use would be declared twice, and each style has to be only itself.
  let taken = false
  let mixed = false
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'eft') taken = true
    if (style === 'esm' && ts.isCallExpression(node) && required(node)) mixed = true
    if (style === 'commonjs' && (ts.isImportDeclaration(node) || ts.isExportAssignment(node))) mixed = true
    if (!taken && !mixed) ts.forEachChild(node, visit)
  }
  visit(source)
  const found = exported(source, style)
  if (taken || mixed || found.length !== 1) return null
  const spreadAt = list(found[0]!, imports(source))
  if (spreadAt === null) return null
  // A directive as 'use strict' has to stay first.
  const first = source.statements.find(
    (s) => !(ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression))
  )!
  return { style, importAt: first.getStart(), spreadAt }
}

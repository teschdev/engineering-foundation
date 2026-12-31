// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'

/** Where a list of configurations starts in an `export default`, for the layouts that are recognized. */
function list(expression: ts.Expression, imported: ReadonlyMap<string, string>): number | null {
  if (ts.isArrayLiteralExpression(expression)) return expression.getStart() + 1
  if (!ts.isCallExpression(expression)) return null
  const callee = expression.expression
  // `defineConfig` of ESLint, or `config` of typescript-eslint: both take lists among their arguments.
  const known =
    (ts.isIdentifier(callee) && imported.get(callee.text) === 'eslint/config') ||
    (ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'config' &&
      ts.isIdentifier(callee.expression) &&
      imported.get(callee.expression.text) === 'typescript-eslint')
  const open = expression.getChildren().find((child) => child.kind === ts.SyntaxKind.OpenParenToken)
  return known && open ? open.getEnd() : null
}

/**
 * The two places where an ES module configuration can load one more list: before its first
 * statement, and first in what it exports. Null for anything else, which stays with a person.
 * The file is parsed, never run.
 */
export function flatConfig(text: string): { importAt: number; spreadAt: number } | null {
  if (text.length > 262144) return null
  const source = ts.createSourceFile('eslint.config.mjs', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const broken = (source as unknown as { parseDiagnostics: readonly unknown[] }).parseDiagnostics
  if (broken.length) return null
  const imported = new Map<string, string>()
  const exported: ts.ExportAssignment[] = []
  for (const statement of source.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) exported.push(statement)
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const from = statement.moduleSpecifier.text
    const clause = statement.importClause
    if (clause?.name) imported.set(clause.name.text, from)
    const bindings = clause?.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) imported.set(bindings.name.text, from)
    else if (bindings) for (const element of bindings.elements) imported.set(element.name.text, from)
  }
  // A name already in use would be declared twice.
  let taken = false
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === 'eft') taken = true
    if (!taken) ts.forEachChild(node, visit)
  }
  visit(source)
  if (taken || exported.length !== 1) return null
  const spreadAt = list(exported[0]!.expression, imported)
  return spreadAt === null ? null : { importAt: source.statements[0]!.getStart(), spreadAt }
}

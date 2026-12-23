// SPDX-License-Identifier: MPL-2.0
import ts from 'typescript'
import { source } from './graph.js'

// Never evaluate calls, names, spread, accessors or computed property names.
function literal(node: ts.Expression, depth: number): unknown {
  if (depth > 16) throw Error()
  if (ts.isStringLiteralLike(node)) return node.text
  if (ts.isNumericLiteral(node)) {
    const number = Number(node.text)
    if (!Number.isFinite(number) || (Number.isInteger(number) && !Number.isSafeInteger(number))) throw Error()
    return number
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((e) => literal(e, depth + 1))
  if (ts.isObjectLiteralExpression(node)) {
    const entries = new Map<string, unknown>()
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop) || !(ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)))
        throw Error()
      if (entries.has(prop.name.text) || ['__proto__', 'constructor', 'prototype'].includes(prop.name.text))
        throw Error()
      entries.set(prop.name.text, literal(prop.initializer, depth + 1))
    }
    return Object.fromEntries(entries)
  }
  throw Error()
}
export function literalConfig(path: string, text: string): unknown {
  const file = source(path, text)
  const stmt = file?.statements[0]
  if (!stmt || file?.statements.length !== 1) return
  try {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) return literal(stmt.expression, 0)
    if (
      ts.isExpressionStatement(stmt) &&
      ts.isBinaryExpression(stmt.expression) &&
      stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      stmt.expression.left.getText(file) === 'module.exports'
    )
      return literal(stmt.expression.right, 0)
  } catch {
    return
  }
}

export function skipped(path: string, text: string): number[] | undefined {
  const file = source(path, text)
  if (!file) return
  const lines: number[] = []
  const stack: ts.Node[] = [file]
  while (stack.length) {
    const n = stack.pop()
    if (!n) break
    if (
      ts.isCallExpression(n) &&
      /^(?:(it|test|describe)\.(skip|todo)|xit|xdescribe|xtest)$/.test(n.expression.getText(file))
    )
      lines.push(file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1)
    ts.forEachChild(n, (c) => {
      stack.push(c)
    })
  }
  return lines.sort((a, b) => a - b)
}

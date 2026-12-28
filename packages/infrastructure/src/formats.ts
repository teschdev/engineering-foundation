// SPDX-License-Identifier: MPL-2.0
import { visit, parse } from 'jsonc-parser'
import { isCollection, isMap, isScalar, parseDocument, visit as walkYaml } from 'yaml'

export type Document = Record<string, unknown>

function unsafeKey(key: string): boolean {
  return key === '__proto__' || key === 'prototype' || key === 'constructor'
}

function checkNumber(value: unknown): void {
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
  )
    throw Error('unsafe-number')
}

const coreScalarTags = new Set(
  ['str', 'bool', 'null', 'int', 'float'].map((name) => 'tag:yaml.org,2002:' + name)
)

export function declarative(text: string, path: string, issues: Set<string>): Document {
  let value: unknown
  if (/\.ya?ml$/.test(path)) {
    // yaml's pairwise duplicate test is quadratic. Check every map below in
    // linear expected time before conversion, including quoted equivalent keys.
    const doc = parseDocument(text, {
      uniqueKeys: false,
      schema: 'core',
      resolveKnownTags: false,
      prettyErrors: false
    })
    if (doc.errors.length || doc.warnings.length) throw Error()
    // Check the representation before converting keys or expanding collections.
    walkYaml(doc, {
      Collection(_, node, ancestors): void {
        const expected = isMap(node) ? 'tag:yaml.org,2002:map' : 'tag:yaml.org,2002:seq'
        if (node.tag && node.tag !== expected) throw Error('unsupported-tag')
        if (ancestors.filter(isCollection).length >= 64) {
          issues.add('configuration-depth')
          throw Error()
        }
        if (isMap(node)) {
          const keys = new Set<string>()
          for (const { key } of node.items) {
            if (
              !isScalar(key) ||
              typeof key.value !== 'string' ||
              unsafeKey(key.value) ||
              key.value === '<<' ||
              keys.has(key.value)
            )
              throw Error('ambiguous-key')
            keys.add(key.value)
          }
        }
      },
      Alias(): never {
        throw Error()
      },
      Scalar(_, node): void {
        if (node.tag && !coreScalarTags.has(node.tag)) throw Error('unsupported-tag')
        checkNumber(node.value)
      }
    })
    value = doc.toJS({ maxAliasCount: 0 })
  } else {
    const comments = /(^|\/)(tsconfig([\w.-]*)|angular)\.json$/.test(path)
    const options = { disallowComments: !comments, allowTrailingComma: comments }
    const stack: Set<string>[] = []
    function enter(): void {
      if (stack.length >= 64) {
        issues.add('configuration-depth')
        throw Error()
      }
      stack.push(new Set())
    }
    function leave(): void {
      stack.pop()
    }
    visit(
      text,
      {
        onLiteralValue: checkNumber,
        onObjectBegin: enter,
        onArrayBegin: enter,
        onArrayEnd: leave,
        onObjectEnd: leave,
        onError(): never {
          throw Error()
        },
        onObjectProperty(key, offset): void {
          const keys = stack.at(-1)
          if (!keys || keys.has(key) || unsafeKey(key)) {
            issues.add('ambiguous-key')
            issues.add('invalid-key:' + path + '#' + offset)
            throw Error()
          }
          keys.add(key)
        }
      },
      options
    )
    value = comments ? parse(text, [], options) : JSON.parse(text)
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error()
  return value as Document
}

export function inputKind(path: string): 'text' | 'document' | undefined {
  if (
    /(^|\/)(tsconfig[\w.-]*\.json|\.eslintrc(?:\.json|\.ya?ml)?|\.dependency-cruiser\.json|(?:jest|vitest|karma)\.config\.json|coverage-summary\.json|security-report\.json|\.nycrc\.json)$/.test(
      path
    ) ||
    /^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(path)
  )
    return 'document'
  if (
    /\.(?:[cm]?[jt]sx?|md|mdc|puml|mmd)$/i.test(path) ||
    /(^|\/)(CODEOWNERS|\.nvmrc|\.node-version|\.cursorrules|jsconfig[\w.-]*\.json)$/.test(path)
  )
    return 'text'
}

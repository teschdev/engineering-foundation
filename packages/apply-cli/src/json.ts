// SPDX-License-Identifier: MPL-2.0
import type { Verification } from '@eft/apply'
import type { ChangePlan } from '@eft/core'

/** The shape of urn:eft:setup:v1. A change here that a reader could notice is a new version. */
const head = (command: 'plan' | 'verify', toolVersion: string, schemaVersion = '1.0.0'): object => ({
  schemaVersion,
  toolVersion,
  command
})

// JSON leaves these as they are, and a terminal would obey them. Escaped, the value is the same.
function document(value: object): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f\p{Cf}\u2028\u2029]/gu, (found) =>
    Array.from(
      { length: found.length },
      (_, i) => `\\u${found.charCodeAt(i).toString(16).padStart(4, '0')}`
    ).join('')
  )
}

export function planDocument(plan: ChangePlan, toolVersion: string): string {
  const { operations, intents } = plan.content
  const planned = new Set(operations.map((o) => o.id))
  const others = intents.filter((i) => i.operationId === null || !planned.has(i.operationId))
  // New files and lines added to configuration as code are listed apart.
  const about = (id: string): object => {
    const target = intents.find((i) => i.operationId === id)?.target
    return { capabilityId: target?.capabilityId ?? null, scope: target?.scope ?? null }
  }
  const dependencies = operations.flatMap(({ id, preview }): object[] =>
    'name' in preview ? [{ ...preview, ...about(id) }] : []
  )
  const files = operations.flatMap(({ id, preview }): object[] => {
    if ('addedLine' in preview || 'name' in preview) return []
    return 'addedLines' in preview
      ? [{ path: preview.path, action: 'add-lines', line: preview.line, lines: preview.addedLines, ...about(id) }]
      : [{ path: preview.path, action: 'create', lines: preview.content.trimEnd().split('\n'), ...about(id) }]
  })
  const replaces = operations.some(({ preview }) => 'before' in preview && preview.before === false)
  return document({
    // A plan says in its version that it holds what an older reader does not know.
    ...head('plan', toolVersion, dependencies.length ? '1.3.0' : files.length || operations.some(({ preview }) => 'usedBy' in preview) ? '1.2.0' : replaces ? '1.1.0' : '1.0.0'),
    ...(files.length ? { files } : {}),
    ...(dependencies.length ? { dependencies } : {}),
    changes: operations.flatMap(({ id, preview }) => {
      if (!('addedLine' in preview)) return []
      const target = intents.find((i) => i.operationId === id)?.target
      const { path, line, addedLine, risk } = preview
      const replaced = preview.before === false
      return [
        {
          path,
          line,
          ...(replaced ? { replacedLine: `"${preview.key.split('.')[1]!}": false` } : {}),
          addedLine: addedLine.trim(),
          risk,
          ...(preview.usedBy ? { usedBy: preview.usedBy } : {}),
          capabilityId: target?.capabilityId ?? null,
          scope: target?.scope ?? null
        }
      ]
    }),
    waiting: others
      .filter((i) => i.deferred)
      .map(({ target }) => ({ capabilityId: target.capabilityId, scope: target.scope })),
    left: others
      .filter((i) => !i.deferred)
      .map(({ classification, target }) => ({
        classification,
        capabilityId: target.capabilityId,
        scope: target.scope
      }))
  })
}

export function verifyDocument(result: Verification, verified: boolean, toolVersion: string): string {
  const { attempt, operations, changed, incomparable, partial } = result
  return document({
    ...head('verify', toolVersion),
    verified,
    attempt,
    operations,
    changed,
    // Only a code. A message could name a place on this machine.
    incomparable: incomparable === null || /^[a-z-]+$/u.test(incomparable) ? incomparable : 'unreadable',
    partial
  })
}

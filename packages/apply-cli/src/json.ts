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
  return document({
    // A plan that replaces a written value says so, and is the only one with the newer version.
    ...head(
      'plan',
      toolVersion,
      operations.some(({ preview }) => 'before' in preview && preview.before === false) ? '1.1.0' : '1.0.0'
    ),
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

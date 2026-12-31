// SPDX-License-Identifier: MPL-2.0
/** What undoing a file and undoing an installation judge in the same way. */
import { type Journal, type OperationState, type Stored, type Unresolved } from '@eft/infrastructure/journal'
import { openTarget, rootIdentity } from '@eft/infrastructure/writer'

export const open: readonly OperationState[] = ['pending', 'prepared', 'indeterminate']
export const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

export async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v, i) => v === b[i])
/** Whether a write of `to` over `from`, stopped part way, can have left this. */
export function halfWritten(found: Uint8Array, from: Uint8Array, to: Uint8Array): boolean {
  let head = 0
  while (head < found.length && head < to.length && found[head] === to[head]) head++
  // Longer than before: nothing of `from` is left after what was written.
  if (found.length > from.length) return head === found.length
  if (found.length !== from.length) return false
  let tail = found.length
  while (tail > 0 && found[tail - 1] === from[tail - 1]) tail--
  return tail <= head
}

/**
 * Whether an ESLint configuration beside the file of rules still names it. It is read from the
 * project as it is now: the person, a formatter or a later run may have moved the line.
 */
export function loaded(root: string, path: string): boolean {
  if (!/^eslint\.eft\.[mc]js$/u.test(nameOf(path))) return false
  const directory = path.slice(0, path.length - nameOf(path).length)
  const anchor = rootIdentity(root)
  return ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].some((extension) => {
    const name = `eslint.config.${extension}`
    const config = openTarget(root, directory + name, anchor)
    try {
      return config.has(name) && Buffer.from(config.read()).includes('eslint.eft')
    } finally {
      config.close(false)
    }
  })
}

/** Once the file is settled, earlier tries at putting it back have nothing left to say. */
export function settleRestorations(journal: Journal, of: string, path: string): boolean {
  let recorded = true
  let unresolved: Unresolved[]
  try {
    unresolved = journal.unresolved()
  } catch {
    // The file is already written by now, so this is a report and never a refusal.
    return false
  }
  for (const { attempt, reason } of unresolved) {
    if (reason !== 'unfinished') continue
    let stored: Stored
    try {
      stored = journal.open(attempt)
    } catch {
      // It is about another root, above or below this one.
      continue
    }
    try {
      if (stored.restorationOf !== of) continue
      for (const o of stored.operations)
        if (o.path === path && open.includes(o.state)) stored.mark(o.id, 'left-as-is')
    } catch {
      recorded = false
    }
  }
  return recorded
}

/** Whether this restoration, stopped part way, can have left the content while writing the original. */
export async function leftBy(
  restoration: Stored,
  path: string,
  original: Uint8Array,
  found: Uint8Array
): Promise<boolean> {
  for (const o of restoration.operations) {
    if (o.path !== path || !open.includes(o.state)) continue
    // A restoration with nothing kept was creating the file again, so even an empty file is its own.
    const from = o.backup ? await restoration.original(o.id) : new Uint8Array()
    if (o.backup && same(found, from)) continue
    if (!same(found, original) && halfWritten(found, from, original)) return true
  }
  return false
}

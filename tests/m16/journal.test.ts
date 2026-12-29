// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { openJournal } from '../../packages/infrastructure/src/journal.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function record(): { journal: ReturnType<typeof openJournal>; directory: string } {
  const base = mkdtempSync(join(tmpdir(), 'eft-journal-'))
  created.push(base)
  mkdirSync(join(base, 'copy'))
  const directory = join(base, 'record')
  return { journal: openJournal(directory, join(base, 'copy')), directory }
}
const digest = (bytes: Uint8Array): string => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
function operation(id: number, size = 8): Parameters<ReturnType<typeof openJournal>['begin']>[1][number] {
  const original = new Uint8Array(size).fill(97)
  return {
    id: 'o' + id,
    path: `p${id}/c.json`,
    original,
    beforeDigest: digest(original),
    afterDigest: digest(new Uint8Array(1))
  }
}
const some = (count: number, size?: number): ReturnType<typeof operation>[] =>
  Array.from({ length: count }, (_, i) => operation(i, size))

describe.skipIf(process.platform !== 'linux')('what the record accepts', () => {
  test('sixteen operations and no more', async () => {
    await expect(record().journal.begin('plan', some(16))).resolves.toBeDefined()
    await expect(record().journal.begin('plan', some(17))).rejects.toThrow('journal-operation-count')
  })
  test('8 MiB of originals and no more', async () => {
    await expect(record().journal.begin('plan', some(8, 1048576))).resolves.toBeDefined()
    await expect(record().journal.begin('plan', some(9, 1048576))).rejects.toThrow('journal-too-large')
  })
  test('only the bytes the plan said it would replace', async () => {
    const wrong = { ...operation(0), beforeDigest: digest(new Uint8Array(2)) }
    await expect(record().journal.begin('plan', [wrong])).rejects.toThrow('journal-original-mismatch')
  })
  test('a state left half stored by a killed process does not spoil the attempt', async () => {
    const { journal, directory } = record()
    const attempt = await journal.begin('plan', some(1))
    attempt.mark('o0', 'prepared')
    writeFileSync(join(directory, attempt.id, '.partial-killed'), '')
    expect(journal.open(attempt.id).operations[0]!.state).toBe('prepared')
    expect(readdirSync(join(directory, attempt.id)).filter((n) => n.startsWith('.partial'))).toHaveLength(1)
  })
  test('only the bytes that are about to be written, and they are checked when read', async () => {
    const { journal, directory } = record()
    const intended = new Uint8Array(1)
    await expect(journal.begin('plan', [{ ...operation(0), intended: new Uint8Array(2) }])).rejects.toThrow(
      'journal-intended-mismatch'
    )
    const attempt = await journal.begin('plan', [{ ...operation(0), intended }])
    writeFileSync(join(directory, attempt.id, 'intended-0'), 'other')
    await expect(journal.open(attempt.id).intended('o0')).rejects.toThrow('journal-intended-mismatch')
  })
})

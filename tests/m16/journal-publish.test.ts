// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { openJournal } from '../../packages/infrastructure/src/journal.js'

// What is on disk while a state is being written is what a process killed there would leave.
const seen = vi.hoisted(() => ({ attempt: '', names: [] as string[][] }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const writeFileSync: typeof fs.writeFileSync = (file, data, options) => {
    if (typeof data === 'string' && data.includes('"state"')) seen.names.push(fs.readdirSync(seen.attempt))
    fs.writeFileSync(file, data, options)
  }
  return { ...fs, writeFileSync }
})

test.skipIf(process.platform !== 'linux')(
  'a state appears under its name only when it is whole',
  async () => {
    const base = mkdtempSync(join(tmpdir(), 'eft-publish-'))
    try {
      mkdirSync(join(base, 'copy'))
      const journal = openJournal(join(base, 'record'), join(base, 'copy'))
      const original = new Uint8Array([1])
      const beforeDigest = 'sha256:' + createHash('sha256').update(original).digest('hex')
      const attempt = await journal.begin('plan', [
        { id: 'o', path: 'c.json', original, beforeDigest, afterDigest: beforeDigest }
      ])
      seen.attempt = attempt.directory
      attempt.mark('o', 'completed')
      expect(seen.names).toHaveLength(1)
      expect(seen.names[0]!.filter((name) => name.startsWith('event-'))).toEqual([])
      expect(readdirSync(attempt.directory).filter((n) => /^event-|^\.partial/u.test(n))).toEqual([
        'event-0000.json'
      ])
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  }
)

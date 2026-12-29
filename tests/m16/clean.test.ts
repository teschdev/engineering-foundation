// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { run, type Terminal } from '../../packages/apply-cli/src/index.js'
import { openJournal, removeAttempts, surveyRecord } from '../../packages/infrastructure/src/journal.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
const bytes = new Uint8Array([1])
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const operation = { id: 'o', path: 'c.json', original: bytes, beforeDigest: digest, afterDigest: digest }

interface Sample {
  readonly directory: string
  readonly project: string
  readonly add: (state: 'completed' | 'indeterminate', planId?: string) => Promise<string>
}
function sample(): Sample {
  const base = mkdtempSync(join(tmpdir(), 'eft-clean-'))
  created.push(base)
  const project = join(base, 'copy')
  const directory = join(base, 'record')
  mkdirSync(project)
  const journal = openJournal(directory, project)
  return {
    directory,
    project,
    add: async (state, planId = 'plan'): Promise<string> => {
      const attempt = await journal.begin(planId, [operation])
      attempt.mark('o', state)
      return attempt.id
    }
  }
}

interface Session {
  readonly io: Terminal
  readonly lines: string[]
}
function session(answer: string | (() => Promise<string>), terminal: Partial<Terminal> = {}): Session {
  const lines: string[] = []
  return {
    lines,
    io: {
      cwd: tmpdir(),
      version: '1.0.0',
      interactive: true,
      ci: false,
      domain: () => ({}),
      out: (line) => void lines.push(line),
      error: (line) => void lines.push(line),
      ask: () => (typeof answer === 'string' ? Promise.resolve(answer) : answer()),
      ...terminal
    }
  }
}
const cleanIt = (s: Sample, t: Session): Promise<number> => run(['clean', '--record', s.directory], t.io)

describe.skipIf(process.platform !== 'linux')('cleaning the record', () => {
  test('deletes what is closed, keeps what is unfinished and what it needs', async () => {
    const s = sample()
    await s.add('completed')
    const unfinished = await s.add('indeterminate')
    const restored = await s.add('completed')
    const restoring = await s.add('indeterminate', 'restore:' + restored)
    const t = session('clean 1')
    expect(await cleanIt(s, t)).toBe(0)
    expect(readdirSync(s.directory).sort()).toEqual([unfinished, restored, restoring].sort())
    expect(t.lines.join('\n')).toContain('Kept, because something is unfinished: 3.')
  })
  test('keeps what it cannot read, and the attempt that was being restored by it', async () => {
    const s = sample()
    const restored = await s.add('completed')
    const damaged = await s.add('completed', 'restore:' + restored)
    writeFileSync(join(s.directory, damaged, 'event-0001.json'), '')
    writeFileSync(join(s.directory, 'notes.txt'), 'mine')
    expect(await cleanIt(s, session('clean 1'))).toBe(0)
    expect(readdirSync(s.directory).sort()).toEqual([restored, damaged, 'notes.txt'].sort())
  })
  test('deletes about a directory that is gone', async () => {
    const s = sample()
    await s.add('completed')
    rmSync(s.project, { recursive: true })
    expect(await cleanIt(s, session('clean 1'))).toBe(0)
    expect(readdirSync(s.directory)).toEqual([])
  })
  test.each([
    ['another answer', session('yes')],
    ['CI', session('clean 1', { ci: true })],
    ['no terminal', session('clean 1', { interactive: false })]
  ])('deletes nothing with %s', async (_, t) => {
    const s = sample()
    const id = await s.add('completed')
    expect(await cleanIt(s, t)).toBe(1)
    expect(readdirSync(s.directory)).toEqual([id])
  })
  test('leaves what became needed while the person was being asked', async () => {
    const s = sample()
    const id = await s.add('completed')
    const t = session(async () => {
      await s.add('indeterminate', 'restore:' + id)
      return 'clean 1'
    })
    expect(await cleanIt(s, t)).toBe(3)
    expect(existsSync(join(s.directory, id))).toBe(true)
  })
  test('deletes only what is closed, even when told otherwise', async () => {
    const s = sample()
    const id = await s.add('indeterminate')
    expect(removeAttempts(s.directory, [id])).toEqual({ removed: 0, left: 1 })
    expect(readdirSync(s.directory)).toEqual([id])
  })
  test('puts back what a restore that started meanwhile needs', async () => {
    const s = sample()
    const id = await s.add('completed')
    renameSync(join(s.directory, id), join(s.directory, '.removed-' + id))
    await expect(s.add('indeterminate', 'restore:' + id)).rejects.toThrow('nothing-to-restore')
    expect(readdirSync(s.directory)).toEqual(['.removed-' + id])
    renameSync(join(s.directory, '.removed-' + id), join(s.directory, id))
    const restoring = await s.add('indeterminate', 'restore:' + id)
    renameSync(join(s.directory, id), join(s.directory, '.removed-' + id))
    expect(removeAttempts(s.directory, [])).toEqual({ removed: 0, left: 0 })
    expect(readdirSync(s.directory).sort()).toEqual([id, restoring].sort())
  })
  test('puts back what is needed even when the person says no', async () => {
    const s = sample()
    const id = await s.add('completed')
    await s.add('completed')
    await s.add('indeterminate', 'restore:' + id)
    renameSync(join(s.directory, id), join(s.directory, '.removed-' + id))
    expect(await cleanIt(s, session('no'))).toBe(1)
    expect(existsSync(join(s.directory, id))).toBe(true)
  })
  test('leaves alone what is not its own, whatever it is called', async () => {
    const s = sample()
    mkdirSync(join(s.directory, '.removed-photos'))
    writeFileSync(join(s.directory, '.removed-notes.txt'), 'mine')
    expect(await cleanIt(s, session(''))).toBe(0)
    expect(readdirSync(s.directory).sort()).toEqual(['.removed-notes.txt', '.removed-photos'])
  })
  test('says what is left when a deletion fails', async () => {
    const s = sample()
    const id = await s.add('completed')
    const t = session(() => {
      chmodSync(join(s.directory, id), 0o500)
      return Promise.resolve('clean 1')
    })
    // Permissions do not stop root, so there is nothing to see in that case.
    if (process.getuid?.() === 0) return
    expect(await cleanIt(s, t)).toBe(3)
    expect(t.lines.join('\n')).toContain('Left: 1.')
    chmodSync(join(s.directory, '.removed-' + id), 0o700)
  })
  test('finishes a removal that was interrupted, which blocks nothing meanwhile', async () => {
    const s = sample()
    const id = await s.add('completed')
    renameSync(join(s.directory, id), join(s.directory, '.removed-' + id))
    rmSync(join(s.directory, '.removed-' + id, 'intent.json'))
    const journal = openJournal(s.directory, s.project)
    expect([journal.attempts(), journal.unresolved(), surveyRecord(s.directory).unreadable]).toEqual([
      [],
      [],
      []
    ])
    expect(removeAttempts(s.directory, [])).toEqual({ removed: 0, left: 0 })
    expect(readdirSync(s.directory)).toEqual([])
  })
  test('refuses a folder that others can read, and makes none', async () => {
    const s = sample()
    await s.add('completed')
    chmodSync(s.directory, 0o755)
    expect(() => surveyRecord(s.directory)).toThrow('journal-not-private')
    expect(() => surveyRecord(s.directory + '-other')).toThrow('no-record')
    expect(existsSync(s.directory + '-other')).toBe(false)
  })
  test('takes no directory', async () => {
    const s = sample()
    expect(await run(['clean', s.project, '--record', s.directory], session('').io)).toBe(2)
  })
})

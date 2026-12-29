// SPDX-License-Identifier: MPL-2.0
import {
  appendFileSync,
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  lstatSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { checkFilesystem, openTarget, rootIdentity } from '../../packages/infrastructure/src/writer.js'
import { cases } from './cases.js'

const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
let ext4 = true
try {
  checkFilesystem(tmpdir())
} catch {
  ext4 = false
}

const original = 'original\n'
const planned = 'planned\n'
const theirs = 'third party\n'
const names = { staged: 'c.json.x.staged', aside: 'c.json.x.aside' }

/** Every plain file below, by content. A link is not followed. */
function contents(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    const info = lstatSync(path)
    if (info.isDirectory()) return contents(path)
    return info.isFile() ? [readFileSync(path, 'utf8')] : []
  })
}

/** What another program may do to the folder between two steps. None destroys someone else's bytes. */
const actions: Record<string, (base: string) => void> = {
  nothing: () => {},
  'save over the name': (base) => save(join(base, 'p/c.json')),
  'edit the copy set aside': (base) => edit(join(base, 'p', names.aside)),
  'remove the name': (base) => quiet(() => renameSync(join(base, 'p/c.json'), join(base, 'taken'))),
  'link at the name': (base) =>
    quiet(() => {
      writeFileSync(join(base, 'outside'), theirs)
      symlinkSync(join(base, 'outside'), join(base, 'p/c.json'))
    }),
  'folder at the name': (base) => quiet(() => mkdirSync(join(base, 'p/c.json'))),
  'second name for the file': (base) => quiet(() => linkSync(join(base, 'p/c.json'), join(base, 'twin'))),
  'swap the folder for a link': (base) =>
    quiet(() => {
      mkdirSync(join(base, 'elsewhere'))
      writeFileSync(join(base, 'elsewhere/c.json'), theirs)
      renameSync(join(base, 'p'), join(base, 'moved'))
      symlinkSync(join(base, 'elsewhere'), join(base, 'p'))
    }),
  'read only': (base) => quiet(() => chmodSync(join(base, 'p/c.json'), 0o400))
}
function quiet(run: () => void): void {
  try {
    run()
  } catch {
    // The file or folder is not there at this step.
  }
}
/** As an editor saves: a new file under the same name, only where there is none or one of our own. */
function save(path: string): void {
  quiet(() => {
    const present = lstatSync(path, { throwIfNoEntry: false })
    // Saving over a file replaces its bytes, which are then not expected to survive.
    if (present) return
    writeFileSync(path, theirs, { flag: 'wx' })
  })
}
/** As a program holding the file writes to it: the bytes are added to the same file. */
function edit(path: string): void {
  quiet(() => {
    lstatSync(path)
    appendFileSync(path, theirs)
  })
}

describe.skipIf(!ext4)('a third party in the middle of a replacement', () => {
  test('seed 160201: nothing is overwritten and success is only the planned bytes', async () => {
    const seen = new Set<string>()
    await cases(0x160201, 600, (pick) => {
      const base = mkdtempSync(join(tmpdir(), 'eft-race-'))
      created.push(base)
      mkdirSync(join(base, 'p'))
      writeFileSync(join(base, 'p/c.json'), original)
      const target = openTarget(base, 'p/c.json', rootIdentity(base))
      const all = Object.keys(actions)
      const plan = {
        staged: all[pick(all.length)]!,
        aside: all[pick(all.length)]!,
        published: all[pick(all.length)]!
      }
      let outcome = 'threw'
      try {
        outcome = target.replace(Buffer.from(original), Buffer.from(planned), names, (step) =>
          actions[plan[step]]!(base)
        )
      } catch {
        // A refusal is allowed. What is on disk is judged below either way.
      }
      const label = JSON.stringify(plan) + ' ' + outcome
      seen.add(outcome)
      const found = contents(base)
      // The bytes that were there are never lost.
      expect(
        found.some((text) => text.startsWith(original)),
        label
      ).toBe(true)
      // What another program put anywhere stays.
      for (const file of ['outside', 'elsewhere/c.json'])
        quiet(() => expect(readFileSync(join(base, file), 'utf8'), label).toBe(theirs))
      if (outcome === 'replaced') {
        const folder = lstatSync(join(base, 'moved'), { throwIfNoEntry: false }) ? 'moved' : 'p'
        // Unless the folder moved, in which case the caller asks inPlace and reports it.
        if (folder === 'p') expect(found.includes(planned), label).toBe(true)
        else expect(target.inPlace(), label).toBe(false)
      }
      target.close(false)
    })
    // The sequence has to reach the different ends, or it proves little.
    expect([...seen].sort()).toEqual(expect.arrayContaining(['changed', 'occupied', 'replaced', 'threw']))
  }, 60000)
})

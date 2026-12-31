// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { repositoryOf, requireRepository } from '../packages/apply/src/index.js'

/** M20, part 1: EFT writes only inside a repository it can recognize without running git. */
let base: string
const at = (...parts: string[]): string => join(base, ...parts)
const folder = (...parts: string[]): string => (mkdirSync(at(...parts), { recursive: true }), at(...parts))
const head = (...parts: string[]): void => {
  folder(...parts)
  writeFileSync(at(...parts, 'HEAD'), 'ref: refs/heads/main\n')
}

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'eft-repo-')))
  vi.stubEnv('HOME', folder('home'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(base, { recursive: true, force: true })
})

describe('the repository of a directory', () => {
  test('is the nearest one at or above it', () => {
    head('home/work/app/.git')
    const inside = folder('home/work/app/packages/ui')
    expect(repositoryOf(inside)).toBe(at('home/work/app'))
    expect(repositoryOf(at('home/work/app'))).toBe(at('home/work/app'))
    head('home/work/app/packages/ui/.git')
    expect(repositoryOf(inside)).toBe(inside)
  })

  test('may be a worktree or a submodule, named by a .git file', () => {
    head('home/main/.git/worktrees/other')
    const worktree = folder('home/other')
    writeFileSync(at('home/other/.git'), `gitdir: ${at('home/main/.git/worktrees/other')}\n`)
    expect(repositoryOf(worktree)).toBe(worktree)
    writeFileSync(at('home/other/.git'), 'gitdir: ../main/.git/worktrees/other\n')
    expect(repositoryOf(worktree)).toBe(worktree)
  })

  test('is not an empty, pointing-nowhere or linked .git', () => {
    folder('home/empty/.git')
    folder('home/nowhere')
    writeFileSync(at('home/nowhere/.git'), 'gitdir: /does/not/exist\n')
    folder('home/other')
    writeFileSync(at('home/other/.git'), 'something else\n')
    head('elsewhere/.git')
    folder('home/linked')
    symlinkSync(at('elsewhere/.git'), at('home/linked/.git'))
    for (const name of ['empty', 'nowhere', 'other', 'linked'])
      expect(repositoryOf(at('home', name))).toBeNull()
  })

  test('is never one of the home directory or above it', () => {
    head('home/.git')
    head('.git')
    const project = folder('home/project')
    expect(repositoryOf(project)).toBeNull()
    expect(repositoryOf(at('home'))).toBeNull()
    expect(() => requireRepository(project)).toThrow('not-a-git-repository')
  })

  test('keeps the record outside, also beside the project', () => {
    head('home/app/.git')
    const project = folder('home/app/web')
    expect(requireRepository(project, at('home/record'))).toBe(at('home/app'))
    for (const inside of ['home/app/record', 'home/app/web/record'])
      expect(() => requireRepository(project, at(inside))).toThrow('journal-inside-repository')
    expect(() => requireRepository(project, 'record')).toThrow('journal-path-not-absolute')
    expect(() => requireRepository(project, at('home/missing/record'))).toThrow('journal-parent-missing')
  })

  test('keeps the record out of every other repository too', () => {
    head('home/main/.git')
    head('home/main/.git/worktrees/other')
    const worktree = folder('home/other')
    writeFileSync(at('home/other/.git'), `gitdir: ${at('home/main/.git/worktrees/other')}\n`)
    head('home/unrelated/.git')
    for (const record of [
      'home/main/record',
      'home/main/.git/record',
      'home/main/.git/worktrees/other/record',
      'home/unrelated/record'
    ])
      expect(() => requireRepository(worktree, at(record))).toThrow('journal-inside-repository')
  })

  test('is not looked for without a home directory to stop at', () => {
    head('home/app/.git')
    for (const home of ['', at('nowhere')]) {
      vi.stubEnv('HOME', home)
      expect(() => repositoryOf(at('home/app'))).toThrow('home-unknown')
    }
  })
})

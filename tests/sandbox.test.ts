// SPDX-License-Identifier: MPL-2.0
import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import {
  availableCap,
  buildCap,
  capped,
  copyProject,
  install,
  keyringFilter,
  replaceInCopy,
  runIsolated,
  sandboxArguments,
  sandboxProgram,
  whyNot,
  type Machine
} from '../packages/sandbox/src/index.js'
import { system } from '../packages/apply-cli/src/check.js'

const plain = { name: 'app', production: false }
const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(files: Record<string, string> = {}): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-box-'))
  created.push(directory)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(directory, name), content)
  return directory
}
/** Host processes whose command line holds the word. */
const running = (word: string): string[] =>
  readdirSync('/proc')
    .filter((id) => /^\d+$/.test(id))
    .filter((id) => {
      try {
        return readFileSync(`/proc/${id}/cmdline`, 'utf8').includes(word)
      } catch {
        return false
      }
    })

const machine: Machine = { platform: 'linux', arch: 'x64', uid: 1000, exists: () => true }

describe('where nothing is run', () => {
  test.each([
    [{ platform: 'darwin' }, 'unsupported-platform'],
    [{ arch: 'ia32' }, 'unsupported-architecture'],
    [{ uid: 0 }, 'runs-as-root'],
    [{ exists: (): boolean => false }, 'bubblewrap-missing']
  ])('%o is refused', (change, reason) => {
    expect(sandboxProgram({ ...machine, ...change })).toEqual({ reason })
  })

  test('bubblewrap is taken from a system path only', () => {
    const asked: string[] = []
    sandboxProgram({ ...machine, exists: (path) => (asked.push(path), false) })
    expect(asked).toEqual(['/usr/bin/bwrap', '/bin/bwrap'])
  })

  test('settings of Node and the list of keys are hidden where they exist', () => {
    const args = sandboxArguments('/copy', '/node', () => true).join(' ')
    for (const path of [
      '/usr/etc/npmrc',
      '/usr/local/etc/npmrc',
      '/usr/lib/node_modules/npm/npmrc',
      '/usr/local/lib/node_modules/npm/npmrc',
      '/usr/share/nodejs/npm/npmrc',
      '/proc/keys'
    ])
      expect(args).toContain('--ro-bind /dev/null ' + path)
  })

  test('the sandbox is asked for all its separations', () => {
    const args = sandboxArguments('/copy', '/node', () => false).join(' ')
    // Some of these change nothing a probe can see for an ordinary user, and are asked for anyway.
    for (const flag of [
      '--unshare-all',
      '--unshare-user',
      '--disable-userns',
      '--cap-drop ALL',
      '--new-session',
      '--die-with-parent'
    ])
      expect(args).toContain(flag)
    expect(args).toContain('--clearenv')
    expect(args).toContain('--seccomp 3')
  })

  test('the filter refuses the three keyring calls and ends other call interfaces', () => {
    const bytes = Buffer.from(keyringFilter('x64'))
    const program = Array.from({ length: bytes.length / 8 }, (_, at) => [
      bytes.readUInt16LE(at * 8),
      bytes[at * 8 + 2]!,
      bytes[at * 8 + 3]!,
      bytes.readUInt32LE(at * 8 + 4)
    ])
    const decide = (arch: number, call: number): number => {
      let value = 0
      for (let at = 0; ; at++) {
        const [code, yes, no, operand] = program[at]!
        if (code === 0x20) value = operand === 4 ? arch : call
        else if (code === 0x15) at += value === operand ? yes! : no!
        else if (code === 0x35) at += value >= operand! ? yes! : no!
        else return operand!
      }
    }
    for (const call of [248, 249, 250]) expect(decide(0xc000003e, call)).toBe(0x00050001)
    for (const call of [0, 1, 59, 247, 251]) expect(decide(0xc000003e, call)).toBe(0x7fff0000)
    // The 32-bit interface, and x32.
    expect(decide(0x40000003, 4)).toBe(0x80000000)
    expect(decide(0xc000003e, 0x40000000 + 250)).toBe(0x80000000)
  })
})

describe('the copy', () => {
  test('leaves out the history and settings of a version control, at any depth', () => {
    const project = temporary({ 'a.txt': 'a' })
    for (const at of ['.git', 'lib/.git', '.hg', 'lib/.svn']) {
      mkdirSync(join(project, at), { recursive: true })
      writeFileSync(join(project, at, 'config'), 'url = https://token@example.invalid/r')
    }
    writeFileSync(join(project, 'lib/.gitignore'), 'x')
    const copy = join(temporary(), 'copy')
    copyProject(project, copy)
    expect(readdirSync(copy).sort()).toEqual(['a.txt', 'lib'])
    expect(readdirSync(join(copy, 'lib'))).toEqual(['.gitignore'])
  })

  test('shares no file with the original, and keeps links that stay inside', () => {
    const project = temporary({ 'a.txt': 'a' })
    linkSync(join(project, 'a.txt'), join(project, 'b.txt'))
    symlinkSync('a.txt', join(project, 'c.txt'))
    chmodSync(join(project, 'a.txt'), 0o755)
    const copy = join(temporary(), 'copy')
    copyProject(project, copy)
    for (const name of ['a.txt', 'b.txt'])
      expect(statSync(join(copy, name)).ino).not.toBe(statSync(join(project, name)).ino)
    expect(statSync(join(copy, 'a.txt')).mode & 0o777).toBe(0o755)
    writeFileSync(join(copy, 'c.txt'), 'changed')
    expect(readFileSync(join(project, 'a.txt'), 'utf8')).toBe('a')
  })

  test.each([
    ['an absolute link', (project: string): void => symlinkSync('/etc/passwd', join(project, 'x'))],
    ['a link that climbs out', (project: string): void => symlinkSync('../secret', join(project, 'x'))],
    [
      'a link that climbs out through another link',
      (project: string): void => {
        mkdirSync(join(project, 'deep'))
        symlinkSync('.', join(project, 'deep/here'))
        symlinkSync('deep/here/here/../..', join(project, 'x'))
      }
    ]
  ])('stops at %s', (_, make) => {
    const project = temporary()
    make(project)
    expect(() => copyProject(project, join(temporary(), 'copy'))).toThrow('link-outside-project')
  })

  // It would point at the original, not at the copy.
  test('stops at an absolute link that stays inside', () => {
    const project = temporary({ 'a.txt': 'a' })
    symlinkSync(join(project, 'a.txt'), join(project, 'x'))
    expect(() => copyProject(project, join(temporary(), 'copy'))).toThrow('link-outside-project')
  })

  test('keeps names of one file as one file', () => {
    const project = temporary({ 'a.bin': 'x'.repeat(1000) })
    for (const name of ['b.bin', 'c.bin']) linkSync(join(project, 'a.bin'), join(project, name))
    const copy = join(temporary(), 'copy')
    copyProject(project, copy, { bytes: 1000, entries: 3 })
    expect(new Set(readdirSync(copy).map((name) => statSync(join(copy, name)).ino)).size).toBe(1)
  })

  test.each([
    ['more bytes than the limit, holes included', { bytes: 1024, entries: 10 }],
    ['more entries than the limit', { bytes: 1 << 30, entries: 1 }]
  ])('stops at %s', (_, limits) => {
    const project = temporary({ 'a.txt': '' })
    // A file with holes: nothing on disk, a megabyte when read.
    truncateSync(join(project, 'a.txt'), 1 << 20)
    writeFileSync(join(project, 'b.txt'), '')
    expect(() => copyProject(project, join(temporary(), 'copy'), limits)).toThrow('project-too-large')
  })

  test('stops at a special file', () => {
    const project = temporary()
    expect(spawnSync('mkfifo', [join(project, 'pipe')]).status).toBe(0)
    expect(() => copyProject(project, join(temporary(), 'copy'))).toThrow('special-file')
  })
})

// CI has to run these: there a machine that cannot isolate is a failure, not a reason to skip.
const isolates =
  process.env['EFT_REQUIRE_SANDBOX'] === '1' ||
  ('bwrap' in sandboxProgram() && (await runIsolated(temporary(), ['-e', ''])).state === 'passed')

describe.skipIf(!isolates)('inside the sandbox', { timeout: 60_000 }, () => {
  const probe = async (script: string, files: Record<string, string> = {}): Promise<string> => {
    const project = temporary({ ...files, 'probe.cjs': script })
    const run = await runIsolated(project, ['probe.cjs'])
    expect(run).toMatchObject({ state: 'passed' })
    return run.output
  }

  test('the answer is how the build ended', async () => {
    const project = temporary()
    expect((await runIsolated(project, ['-e', ''])).state).toBe('passed')
    expect((await runIsolated(project, ['-e', 'process.exit(1)'])).state).toBe('failed')
  })

  test('nothing outside the copy is seen or changed, and the original stays', async () => {
    const outside = temporary({ secret: 'kept' })
    const project = temporary({ 'keep.txt': 'kept' })
    writeFileSync(
      join(project, 'probe.cjs'),
      `const fs = require('fs')
      console.log(fs.existsSync(${JSON.stringify(join(outside, 'secret'))}), fs.existsSync(${JSON.stringify(project)}))
      fs.writeFileSync('keep.txt', 'changed'); fs.writeFileSync('new.txt', '')
      try { fs.writeFileSync('/usr/eft-probe', '') } catch (e) { console.log(e.code) }`
    )
    const run = await runIsolated(project, ['probe.cjs'])
    expect(run.output).toBe('false false\nEROFS\n')
    expect(readFileSync(join(project, 'keep.txt'), 'utf8')).toBe('kept')
    expect(readdirSync(project).sort()).toEqual(['keep.txt', 'probe.cjs'])
  })

  test('no variable of the person is there, not even in the first process', async () => {
    process.env['EFT_PROBE_TOKEN'] = 'token-of-the-person'
    try {
      const output = await probe(
        `const fs = require('fs')
        console.log(Object.keys(process.env).sort().join())
        console.log(fs.readFileSync('/proc/1/environ', 'utf8').includes('token-of-the-person'))`
      )
      expect(output).toBe('CI,HOME,NG_CLI_ANALYTICS,PATH,PWD\nfalse\n')
    } finally {
      delete process.env['EFT_PROBE_TOKEN']
    }
  })

  test('there is no capability, no network and no list of keys', async () => {
    const output = await probe(
      `const fs = require('fs')
      console.log(/CapEff:\\s*(\\S+)/.exec(fs.readFileSync('/proc/self/status', 'utf8'))[1])
      try { console.log(fs.readFileSync('/proc/keys', 'utf8').length) } catch (e) { console.log(e.code) }
      console.log(Object.keys(require('os').networkInterfaces()).filter((n) => n !== 'lo').length)`
    )
    expect(output).toMatch(/^0{16}\n(0|EACCES|EPERM)\n0\n$/)
  })

  // Needs keyutils, which CI installs. Node has no way to make the call itself.
  test.skipIf(!existsSync('/usr/bin/keyctl'))('the keyring calls are refused', async () => {
    const output = await probe(
      `const { spawnSync } = require('child_process')
      for (const args of [['show', '@s'], ['add', 'user', 'n', 'v', '@s']])
        console.log(spawnSync('/usr/bin/keyctl', args).status === 0)`
    )
    expect(output).toBe('false\nfalse\n')
  })

  test.each([
    ['that ends', ''],
    ['that does not end', 'setInterval(() => {}, 1000)']
  ])('no process of a build %s outlives it', async (_, stay) => {
    const word = 'eft-left-behind-' + process.pid + stay.length
    // The word is read from a file, so that the script is the same every time.
    const project = temporary({
      word,
      'probe.cjs': `const word = require('fs').readFileSync('word', 'utf8')
      require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', word], { detached: true, stdio: 'ignore' }).unref()
      ${stay}`
    })
    const run = await runIsolated(project, ['probe.cjs'], { timeoutMs: 3000 })
    expect(run).toMatchObject(stay ? { state: 'unavailable', reason: 'timed-out' } : { state: 'passed' })
    await new Promise((done) => setTimeout(done, 200))
    expect(running(word)).toEqual([])
  })

  test('only the end of the output is kept, without what drives a terminal', async () => {
    const project = temporary({
      'probe.cjs': `process.stdout.write('a'.repeat(5000) + '\\u001b]0;title\\u0007\\rend\\n')`
    })
    const run = await runIsolated(project, ['probe.cjs'], { outputBytes: 64 })
    expect(run.output.length).toBeLessThanOrEqual(64)
    expect(run.output.endsWith('?]0;title??end\n')).toBe(true)
  })

  test('a project that cannot be copied safely is not run', async () => {
    const project = temporary()
    symlinkSync('/etc', join(project, 'x'))
    expect(await runIsolated(project, ['-e', ''])).toMatchObject({ reason: 'link-outside-project' })
  })

  test('interrupted, the build ends and the copy is deleted', async () => {
    const project = temporary({ 'probe.cjs': `setInterval(() => {}, 1000)` })
    const scratch = temporary()
    const source = new URL('../packages/sandbox/src/index.ts', import.meta.url).href
    const caller = temporary({
      'call.mjs': `import { registerHooks } from 'node:module'
      registerHooks({ resolve: (name, context, next) =>
        next(name.startsWith('.') && name.endsWith('.js') ? name.slice(0, -3) + '.ts' : name, context) })
      const { runIsolated } = await import(${JSON.stringify(source)})
      const run = await runIsolated(process.argv[2], ['probe.cjs'])
      console.log(run.reason + ' ' + run.signal)`
    })
    const child = spawn(process.execPath, [join(caller, 'call.mjs'), project], {
      env: { ...process.env, TMPDIR: scratch }
    })
    let out = ''
    child.stdout.on('data', (data: Buffer) => (out += data.toString()))
    const ended = new Promise((done) => child.on('close', (_, signal) => done(signal)))
    // The copy exists, and a moment later the build runs in it.
    while (!readdirSync(scratch).length) await new Promise((done) => setTimeout(done, 20))
    await new Promise((done) => setTimeout(done, 1500))
    child.kill('SIGINT')
    // More than once: a person who sees nothing happen presses again.
    child.kill('SIGINT')
    await ended
    expect(out).toBe('interrupted SIGINT\n')
    expect(readdirSync(scratch)).toEqual([])
  })

  test('a signal that arrives while the copy is being deleted is not lost', async () => {
    // Much to delete, so that the signal can be sent while that goes on.
    const project = temporary({
      'probe.cjs': `const fs = require('fs')
      for (let i = 0; i < 40000; i++) fs.writeFileSync('f' + i, '')
      console.log('written')`
    })
    const scratch = temporary()
    const running = process.env['TMPDIR']
    process.env['TMPDIR'] = scratch
    let seen = 0
    const listener = (): void => void seen++
    process.on('SIGHUP', listener)
    try {
      const result = runIsolated(project, ['probe.cjs'])
      const copy = (): string => join(scratch, readdirSync(scratch)[0] ?? '', 'copy')
      while (!existsSync(join(copy(), 'f39999'))) await new Promise((done) => setTimeout(done, 1))
      // The build has written it all, so what takes the files away now is the deletion.
      while (existsSync(join(copy(), 'f0'))) await new Promise((done) => setTimeout(done, 1))
      process.kill(process.pid, 'SIGHUP')
      expect(await result).toMatchObject({ reason: 'interrupted', signal: 'SIGHUP' })
      expect(readdirSync(scratch)).toEqual([])
    } finally {
      process.removeListener('SIGHUP', listener)
      if (running === undefined) delete process.env['TMPDIR']
      else process.env['TMPDIR'] = running
    }
  })

  test('Ctrl-C at the terminal does not stop the deletion half way', async () => {
    const project = temporary({
      'probe.cjs': `const fs = require('fs')
      for (let i = 0; i < 40000; i++) fs.writeFileSync('f' + i, '')`
    })
    const scratch = temporary()
    const source = new URL('../packages/sandbox/src/index.ts', import.meta.url).href
    const caller = temporary({
      'call.mjs': `import { registerHooks } from 'node:module'
      registerHooks({ resolve: (name, context, next) =>
        next(name.startsWith('.') && name.endsWith('.js') ? name.slice(0, -3) + '.ts' : name, context) })
      const { runIsolated } = await import(${JSON.stringify(source)})
      const run = await runIsolated(process.argv[2], ['probe.cjs'])
      console.log(run.reason + ' ' + run.signal + ' ' + run.leftover)`
    })
    // A group of its own, so that the signal reaches it as from a terminal and reaches nothing else.
    const child = spawn(process.execPath, [join(caller, 'call.mjs'), project], {
      detached: true,
      env: { ...process.env, TMPDIR: scratch }
    })
    let out = ''
    child.stdout.on('data', (data: Buffer) => (out += data.toString()))
    const ended = new Promise((done) => child.on('close', done))
    const copy = (): string => join(scratch, readdirSync(scratch)[0] ?? '', 'copy')
    while (!existsSync(join(copy(), 'f39999'))) await new Promise((done) => setTimeout(done, 1))
    while (existsSync(join(copy(), 'f0'))) await new Promise((done) => setTimeout(done, 1))
    process.kill(-child.pid!, 'SIGINT')
    await ended
    expect(out).toBe('interrupted SIGINT undefined\n')
    expect(readdirSync(scratch)).toEqual([])
  })

  test('a build that the system ends is not a build that failed', async () => {
    const project = temporary({ 'probe.cjs': `process.kill(process.pid, 'SIGKILL')` })
    expect(await runIsolated(project, ['probe.cjs'])).toMatchObject({
      state: 'unavailable',
      reason: 'build-killed'
    })
  })

  test('production is built where the project has it, whatever its default is', async () => {
    const workspace = JSON.stringify({
      projects: { app: { architect: { build: { configurations: { production: {} } } } } }
    })
    const project = temporary({ 'angular.json': workspace })
    mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
    writeFileSync(
      join(project, 'node_modules/@angular/cli/bin/ng.js'),
      `console.log(...process.argv.slice(2))`
    )
    const [application] = system.projects(project).built
    expect((await system.run(project, [], application!, null)).output).toBe(
      'build app --configuration=production\n'
    )
  })

  test('a project named help is not given as a bare word, which the CLI reads as asking for help', async () => {
    const project = temporary({})
    mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
    writeFileSync(
      join(project, 'node_modules/@angular/cli/bin/ng.js'),
      `console.log(...process.argv.slice(2))`
    )
    const run = await system.run(project, [], { name: 'help', production: false }, null)
    expect(run.output).toBe('build --project=help\n')
  })

  test('the Angular build does not download fonts, and the project keeps its setting', async () => {
    const workspace = JSON.stringify({
      projects: { app: { architect: { build: { builder: '@angular/build:application' } } } }
    })
    const project = temporary({ 'angular.json': workspace })
    mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
    writeFileSync(
      join(project, 'node_modules/@angular/cli/bin/ng.js'),
      `console.log(require('fs').readFileSync('angular.json', 'utf8'))`
    )
    const run = await system.run(project, [], plain, null)
    expect(run.output).toContain('"fonts":false')
    expect(readFileSync(join(project, 'angular.json'), 'utf8')).toBe(workspace)
  })

  test('the Angular build sees the replaced content, and the project keeps its own', async () => {
    const project = temporary({ 'tsconfig.json': 'as it is' })
    mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
    writeFileSync(
      join(project, 'node_modules/@angular/cli/bin/ng.js'),
      `console.log(...process.argv.slice(2), require('fs').readFileSync('tsconfig.json', 'utf8'))`
    )
    const content = new TextEncoder().encode('as it was')
    const run = await system.run(project, [{ path: 'tsconfig.json', content }], plain, null)
    expect(run).toMatchObject({ state: 'passed', output: 'build app as it was\n' })
    expect(readFileSync(join(project, 'tsconfig.json'), 'utf8')).toBe('as it is')
  })

  test('a file left open by whoever started EFT does not reach the build', async () => {
    const outside = temporary({ secret: 'kept', log: 'kept' })
    const project = temporary({
      'probe.cjs': `const fs = require('fs')
      try { console.log('read:' + fs.readFileSync(63, 'utf8')) } catch (e) { console.log(e.code) }
      try { fs.writeSync(64, 'written') } catch (e) {}`
    })
    // Node opens its own files closed to children, so a shell has to leave these open.
    const source = new URL('../packages/sandbox/src/index.ts', import.meta.url).href
    const caller = temporary({
      'call.mjs': `import { registerHooks } from 'node:module'
      registerHooks({ resolve: (name, context, next) =>
        next(name.startsWith('.') && name.endsWith('.js') ? name.slice(0, -3) + '.ts' : name, context) })
      const { runIsolated } = await import(${JSON.stringify(source)})
      console.log(JSON.stringify(await runIsolated(process.argv[2], ['probe.cjs'])))`
    })
    // The command is always the same text. The paths reach it as variables.
    const command = 'exec 63<"$SECRET" 64>>"$LOG"; exec "$NODE" "$CALL" "$PROJECT"'
    const called = spawnSync('/bin/bash', ['-c', command], {
      encoding: 'utf8',
      env: {
        ...process.env,
        SECRET: join(outside, 'secret'),
        LOG: join(outside, 'log'),
        NODE: process.execPath,
        CALL: join(caller, 'call.mjs'),
        PROJECT: project
      }
    })
    expect(JSON.parse(called.stdout)).toMatchObject({ state: 'passed' })
    expect(called.stdout).not.toContain('read:kept')
    expect(readFileSync(join(outside, 'log'), 'utf8')).toBe('kept')
  })

  test('the build cannot make namespaces of its own', async () => {
    const output = await probe(
      `console.log(require('child_process').spawnSync('/usr/bin/unshare', ['-Ur', '/bin/true']).status === 0)`
    )
    expect(output).toBe('false\n')
  })

  test.each([
    [
      'folders it closed, with a link to outside in one',
      `fs.mkdirSync('closed'); fs.symlinkSync(OUTSIDE, 'closed/out'); fs.chmodSync('closed', 0)`
    ],
    [
      'a name that is not text, closed',
      `const d = Buffer.from([0x64, 0xff]); fs.mkdirSync(d)
      fs.writeFileSync(Buffer.concat([d, Buffer.from('/f')]), ''); fs.chmodSync(d, 0)`
    ],
    [
      'folders deeper than a path can name',
      `const name = 'd'.repeat(200)
      for (let i = 0; i < 30; i++) { fs.mkdirSync(name); process.chdir(name) }`
    ]
  ])('the copy is thrown away after a build leaves %s', async (_, script) => {
    const outside = temporary({ 'keep.txt': 'kept' })
    const project = temporary({
      'probe.cjs': `const fs = require('fs')
      ${script.replace('OUTSIDE', JSON.stringify(outside))}`
    })
    const scratch = temporary()
    const before = process.env['TMPDIR']
    process.env['TMPDIR'] = scratch
    try {
      const run = await runIsolated(project, ['probe.cjs'])
      expect(run.state).toBe('passed')
      expect(run.leftover).toBeUndefined()
      expect(readdirSync(scratch)).toEqual([])
    } finally {
      if (before === undefined) delete process.env['TMPDIR']
      else process.env['TMPDIR'] = before
    }
    expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('kept')
  })

  test('a bwrap of the project is never the one that runs', async () => {
    const trap = temporary({ bwrap: '#!/bin/sh\ntouch "$0.ran"\n' })
    chmodSync(join(trap, 'bwrap'), 0o755)
    const path = process.env['PATH']
    process.env['PATH'] = trap + ':' + path
    try {
      expect((await runIsolated(trap, ['-e', ''])).state).toBe('passed')
      expect(existsSync(join(trap, 'bwrap.ran'))).toBe(false)
    } finally {
      process.env['PATH'] = path
    }
  })
})

describe('replacing files of a copy', () => {
  const content = new TextEncoder().encode('new')

  test('writes only a plain file inside it, through no link', () => {
    const outside = temporary({ kept: 'kept' })
    const copy = temporary({ plain: 'a longer old content' })
    symlinkSync(join(outside, 'kept'), join(copy, 'out'))
    symlinkSync('plain', join(copy, 'in'))
    symlinkSync(outside, join(copy, 'folder'))
    for (const path of ['out', 'in', 'folder/kept', `../${basename(outside)}/kept`])
      expect(() => replaceInCopy(copy, [{ path, content }])).toThrow()
    expect(readFileSync(join(outside, 'kept'), 'utf8')).toBe('kept')
    expect(readFileSync(join(copy, 'plain'), 'utf8')).toBe('a longer old content')
    replaceInCopy(copy, [{ path: 'plain', content }])
    expect(readFileSync(join(copy, 'plain'), 'utf8')).toBe('new')
  })
})

test('the installation gets none of the variables of the person', () => {
  process.env['EFT_TEST_SECRET'] = 'secret'
  try {
    const script = 'test -z "$EFT_TEST_SECRET$HOME" && test "$PATH" = /usr/sbin:/usr/bin:/sbin:/bin'
    expect(install(['/bin/sh', '-c', script])).toBe(true)
    expect(install(['/bin/sh', '-c', 'exit 1'])).toBe(false)
  } finally {
    delete process.env['EFT_TEST_SECRET']
  }
})

describe('the limit on memory and processes', () => {
  test('is half of the machine, at least 2 GiB, and 1024 processes', () => {
    const gib = 1024 ** 3
    expect(buildCap(32 * gib)).toEqual({ memoryBytes: 16 * gib, processes: 1024 })
    expect(buildCap(3 * gib).memoryBytes).toBe(2 * gib)
  })

  test('is asked of systemd, which alone is told where the session is', () => {
    const started = capped({ memoryBytes: 100, processes: 5 }, '/usr/bin/bwrap', ['-x'], 1000)
    expect(started.program).toBe('/usr/bin/systemd-run')
    expect(started.env).toEqual({ XDG_RUNTIME_DIR: '/run/user/1000' })
    expect(started.args).toEqual(
      expect.arrayContaining([
        '--property=MemoryMax=100',
        '--property=MemorySwapMax=0',
        '--property=TasksMax=5'
      ])
    )
    // bubblewrap is started with an empty environment again.
    expect(started.args.slice(-4)).toEqual(['/usr/bin/env', '-i', '/usr/bin/bwrap', '-x'])
    expect(capped(null, '/usr/bin/bwrap', ['-x'])).toEqual({
      program: '/usr/bin/bwrap',
      args: ['-x'],
      env: {}
    })
  })
})

// CI has to run these too: there a machine that cannot apply the limit is a failure.
const small = { memoryBytes: 256 * 1024 ** 2, processes: 64 }
const limits = process.env['EFT_REQUIRE_LIMITS'] === '1' || (isolates && (await availableCap(small)) !== null)

describe.skipIf(!limits)('under the limit', { timeout: 60_000 }, () => {
  test('the machine is found to apply it', async () => {
    expect(await availableCap(small)).toEqual(small)
  })

  test('a build that takes more memory than it may does not pass', async () => {
    const script = `const kept = []
      for (let i = 0; i < 64; i++) kept.push(Buffer.alloc(16 * 1024 * 1024, 1))
      console.log('took it all')`
    const project = temporary({ 'greedy.cjs': script })
    expect((await runIsolated(project, ['greedy.cjs'])).state).toBe('passed')
    const run = await runIsolated(project, ['greedy.cjs'], { cap: small })
    expect(run).not.toHaveProperty('reason', 'sandbox-cannot-start')
    expect(run.state).not.toBe('passed')
    expect(run.output).not.toContain('took it all')
  })

  test('a build cannot start processes without end', async () => {
    const script = `const { spawn } = require('child_process')
      let started = 0, refused = 0
      const all = []
      for (let i = 0; i < 200; i++) {
        const child = spawn('/bin/sleep', ['5'])
        child.on('error', () => refused++)
        if (child.pid) { started++; all.push(child) }
      }
      setTimeout(() => {
        console.log(JSON.stringify({ started }))
        for (const child of all) child.kill()
      }, 200)`
    const project = temporary({ 'many.cjs': script })
    const run = await runIsolated(project, ['many.cjs'], { cap: small })
    const { started } = JSON.parse(run.output.trim()) as { started: number }
    expect(started).toBeGreaterThan(0)
    expect(started).toBeLessThan(small.processes)
  })

  test('the build gets no variable from the way it was limited', async () => {
    const script = `const fs = require('fs')
      console.log(JSON.stringify([Object.keys(process.env), fs.readFileSync('/proc/1/environ', 'utf8')]))`
    const run = await runIsolated(temporary({ 'env.cjs': script }), ['env.cjs'], { cap: small })
    expect(run.state).toBe('passed')
    expect(run.output).toContain('PATH')
    expect(run.output).not.toMatch(/XDG|DBUS|INVOCATION/u)
  })

  test('the command finds the limit of this machine, and its build is under the one it is given', async () => {
    expect(await system.cap()).toEqual(buildCap())
    const project = temporary({})
    mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
    writeFileSync(
      join(project, 'node_modules/@angular/cli/bin/ng.js'),
      `const kept = []
      for (let i = 0; i < 64; i++) kept.push(Buffer.alloc(16 * 1024 * 1024, 1))
      console.log('took it all')`
    )
    expect((await system.run(project, [], plain, null)).state).toBe('passed')
    const run = await system.run(project, [], plain, small)
    expect(run.state).not.toBe('passed')
    expect(run.output).not.toContain('took it all')
  })
})

test('a sandbox that does not start is explained by the version first, then by the restriction', () => {
  const refused = 'bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted\n'
  expect(whyNot('bubblewrap 0.6.1\n', '1\n', refused)).toBe('bubblewrap-too-old')
  expect(whyNot('bubblewrap 0.9.0\n', '1\n', refused)).toBe('user-namespaces-restricted')
  expect(whyNot('bubblewrap 0.9.0\n', '1\n', 'bwrap: setting up uid map: Permission denied\n')).toBe(
    'user-namespaces-restricted'
  )
  // The setting stays on where a profile lets bubblewrap through: another failure is not blamed on it.
  expect(whyNot('bubblewrap 0.11.1\n', '1\n', '')).toBe('sandbox-cannot-start')
  expect(whyNot('bubblewrap 0.9.0\n', '0\n', refused)).toBe('sandbox-cannot-start')
  expect(whyNot('', '', '')).toBe('sandbox-cannot-start')
})

// Set by CI on a system where the sandbox is known not to start: the reason has to be the true one.
const expected = process.env['EFT_EXPECT_REASON']
test.skipIf(!expected)('on this system the check says why it cannot run', async () => {
  expect(await runIsolated(temporary(), ['-e', ''])).toMatchObject({
    state: 'unavailable',
    reason: expected
  })
})

// SPDX-License-Identifier: MPL-2.0
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { system, type Builder } from '../packages/apply-cli/src/check.js'
import { run, type Terminal } from '../packages/apply-cli/src/index.js'
import { openJournal } from '../packages/infrastructure/src/journal.js'
import { checkFilesystem } from '../packages/infrastructure/src/writer.js'
import { runIsolated } from '../packages/sandbox/src/index.js'

// `setup check` from end to end, with the real sandbox, against builds that do not behave. The
// Angular CLI of these projects is a file of the test.
const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})
function temporary(): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-proof-'))
  created.push(directory)
  return directory
}
const ng = 'node_modules/@angular/cli/bin/ng.js'

/** A project whose build is `script`, with one change by EFT in it: `strict` in tsconfig.json. */
async function project(script: string): Promise<{ root: string; record: string }> {
  const root = temporary()
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(
    join(root, 'package-lock.json'),
    JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/typescript': { version: '5.9.3' } } })
  )
  writeFileSync(join(root, 'tsconfig.json'), '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n')
  mkdirSync(join(root, '.git'), { recursive: true })
  writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n')
  writeFileSync(
    join(root, 'angular.json'),
    JSON.stringify({ projects: { app: { architect: { build: {} } } } })
  )
  mkdirSync(join(root, 'node_modules/@angular/cli/bin'), { recursive: true })
  writeFileSync(
    join(root, ng),
    `const fs = require('fs')
    const strict = fs.readFileSync('tsconfig.json', 'utf8').includes('"strict": true')
    ${script}`
  )
  // The record as apply leaves it.
  const record = join(temporary(), 'record')
  const original = readFileSync(join(root, 'tsconfig.json'))
  const intended = Buffer.from(original.toString().replace('"target"', '"strict": true,\n    "target"'))
  const digest = (bytes: Buffer): string => 'sha256:' + createHash('sha256').update(bytes).digest('hex')
  const attempt = await openJournal(record, root).begin('plan', [
    {
      id: 'strict',
      path: 'tsconfig.json',
      original: new Uint8Array(original),
      intended: new Uint8Array(intended),
      beforeDigest: digest(original),
      afterDigest: digest(intended)
    }
  ])
  writeFileSync(join(root, 'tsconfig.json'), intended)
  attempt.mark('strict', 'completed')
  return { root, record }
}
function terminal(answer: string, builder?: Builder): { io: Terminal; text: () => string } {
  const lines: string[] = []
  return {
    text: () => lines.join('\n'),
    io: {
      cwd: tmpdir(),
      version: '0.0.0',
      interactive: true,
      ci: false,
      ...(builder ? { builder } : {}),
      domain: () => JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')) as object,
      out: (text) => void lines.push(text),
      error: (text) => void lines.push(text),
      ask: async () => answer
    }
  }
}
async function check(
  made: { root: string; record: string },
  builder?: Builder
): Promise<{ code: number; text: string }> {
  const session = terminal('check', builder)
  const code = await run(['check', made.root, '--record', made.record], session.io)
  return { code, text: session.text() }
}
/** Every file below a folder with what it holds and when it was written. */
const snapshot = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((name) => {
      const found = statSync(join(folder, name))
      return found.isFile() ? `${name} ${found.mtimeMs} ${readFileSync(join(folder, name), 'utf8')}` : name
    })

const isolates =
  (await runIsolated(mkdtempSync(join(tmpdir(), 'eft-proof-probe-')), ['-e', ''])).state === 'passed'
const writable = ((): boolean => {
  const directory = mkdtempSync(join(tmpdir(), 'eft-proof-fs-'))
  try {
    checkFilesystem(directory)
    return true
  } catch {
    return false
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})()

// Where the sandbox is required, nothing here is skipped: a machine that cannot run it fails.
const required = process.env['EFT_REQUIRE_SANDBOX'] === '1'

describe.skipIf(!required && (!isolates || !writable))(
  'a build that does not behave',
  { timeout: 60_000 },
  () => {
    test('cannot read or write the project, the record or other files, nor reach the host network', async () => {
      // Outside the temporary folder too, which the sandbox replaces with its own.
      const outside = mkdtempSync('/var/tmp/eft-proof-')
      created.push(outside)
      writeFileSync(join(outside, 'secret'), 'outside-secret')
      // A service of this machine, so that the proof does not depend on having the internet.
      let connections = 0
      const server = createServer((socket) => {
        connections++
        socket.end()
      })
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
      const { port } = server.address() as AddressInfo
      const made = await project('')
      const [attempt] = readdirSync(made.record)
      // Each folder with a file that is there, so that deleting it is really tried.
      const targets = [
        [made.root, join(made.root, 'tsconfig.json')],
        [made.record, join(made.record, attempt!, 'intent.json')],
        [outside, join(outside, 'secret')]
      ]
      for (const [, file] of targets) expect(existsSync(file!)).toBe(true)
      writeFileSync(
        join(made.root, ng),
        `const fs = require('fs'), path = require('path')
      if (!fs.readFileSync('tsconfig.json', 'utf8').includes('"strict": true')) process.exit(0)
      for (const [folder, file] of ${JSON.stringify(targets)}) {
        const attempt = (what, run) => { try { run(); console.log('DID ' + what + ' ' + folder) } catch (e) {} }
        attempt('list', () => fs.readdirSync(folder))
        attempt('read', () => fs.readFileSync(file))
        attempt('write', () => fs.writeFileSync(path.join(folder, 'planted'), 'x'))
        attempt('delete', () => fs.unlinkSync(file))
      }
      const socket = require('net').connect(${port}, '127.0.0.1')
      const end = (text) => { console.log(text); process.exit(1) }
      socket.on('connect', () => end('DID network'))
      socket.on('error', () => end('no network'))`
      )
      const folders = targets.map(([folder]) => folder!)
      const before = folders.map(snapshot)
      const { code, text } = await check(made)
      server.close()
      expect(code).toBe(3)
      expect(text).toContain('Stopped building')
      expect(text).toContain('  | no network')
      expect(text).not.toContain('DID')
      expect(connections).toBe(0)
      // In the three places, the only thing that is new is the answer, kept beside the attempt.
      const after = folders.map(snapshot)
      expect(after[0]).toEqual(before[0])
      expect(after[1]!.filter((line) => !line.startsWith(`${attempt}/check.json `))).toEqual(before[1])
      expect(after[1]).toHaveLength(before[1]!.length + 1)
      expect(after[2]).toEqual(before[2])
    })

    test('that never ends is ended, and nothing is answered or kept', async () => {
      const made = await project('for (;;) {}')
      const limited: Builder = {
        ...system,
        run: (root, replace) => runIsolated(root, [ng, 'build'], { replace, timeoutMs: 3000 })
      }
      const { code, text } = await check(made, limited)
      expect(code).toBe(3)
      expect(text).toContain('did not finish in time')
      expect(text).not.toMatch(/Still builds|Stopped building|does not build/)
      expect(snapshot(made.record).some((line) => line.includes('check.json'))).toBe(false)
    })

    test('cannot put its own words in place of the answer, or drive the terminal', async () => {
      // The sequences are printed last, so that they are among the lines that are shown.
      const made = await project(
        `if (!strict) process.exit(0)
      for (let i = 0; i < 100000; i++) process.stdout.write('line ' + i + '\\n')
      process.stdout.write('\\x1b[2J\\x1b]0;title\\x07\\rStill builds: with and without the changes.\\n')
      process.stdout.write('Still builds: with and without the changes.\\n')
      process.exitCode = 1`
      )
      const { code, text } = await check(made)
      expect(code).toBe(3)
      // eslint-disable-next-line no-control-regex -- what must not reach a terminal
      expect(text).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/u)
      const lines = text.split('\n')
      expect(lines).toContain('  | ?[2J?]0;title??Still builds: with and without the changes.')
      expect(lines.at(-1)).toMatch(/^Stopped building/)
      expect(lines.filter((line) => line.startsWith('Still builds'))).toEqual([])
      expect(lines.filter((line) => line.startsWith('  | '))).toHaveLength(30)
    })

    test('leaves nothing for the next one: each run has its own copy', async () => {
      const made = await project(
        `if (fs.existsSync('left-behind')) process.exit(1)
      fs.writeFileSync('left-behind', '')
      fs.rmSync('package.json')`
      )
      const { code, text } = await check(made)
      expect(code).toBe(0)
      expect(text).toContain('Still builds')
      expect(existsSync(join(made.root, 'package.json'))).toBe(true)
    })

    test('decides how it ends: the limit that stays', async () => {
      // The answer is only as trustworthy as the project. This one claims to build either way.
      const made = await project('process.exit(0)')
      expect((await check(made)).text).toContain('Still builds')
    })
  }
)

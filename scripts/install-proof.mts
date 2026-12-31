// SPDX-License-Identifier: MPL-2.0
/**
 * Installs bubblewrap for real, through `setup check` of the built package, as a person would at a
 * terminal. It changes the machine, so it runs only where that machine is thrown away: CI, on a
 * runner without bubblewrap. `script` gives the command a terminal.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

assert.equal(process.env['EFT_DISPOSABLE_MACHINE'], '1', 'This installs a package: see the file.')
assert(!existsSync('/usr/bin/bwrap'), 'bubblewrap is already here: there is nothing to prove.')

const work = mkdtempSync(join(tmpdir(), 'eft-install-'))
const archive = readdirSync('dist').find((name) => name.endsWith('.tgz'))
assert(archive, 'build the package first')
assert.equal(spawnSync('tar', ['-xzf', join('dist', archive), '-C', work]).status, 0)

const project = join(work, 'project')
mkdirSync(join(project, 'node_modules/@angular/cli/bin'), { recursive: true })
mkdirSync(join(project, '.git'))
writeFileSync(join(project, '.git/HEAD'), 'ref: refs/heads/main\n')
writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'sample' }))
writeFileSync(
  join(project, 'angular.json'),
  JSON.stringify({ projects: { app: { architect: { build: {} } } } })
)
writeFileSync(join(project, 'node_modules/@angular/cli/bin/ng.js'), `console.log('built')`)

const quoted = (path: string): string => `'${path.replaceAll("'", `'\\''`)}'`
const command = [
  process.execPath,
  join(work, 'package/lib/launch/src/index.js'),
  ...['setup', 'check', project, '--record', join(work, 'record')]
]
  .map(quoted)
  .join(' ')

/** Runs the command and types each answer when its question shows. */
async function session(answers: [asked: string, typed: string][]): Promise<{ code: number; said: string }> {
  // Without the variables of CI, where the command refuses to run.
  const env = { HOME: work, PATH: '/usr/bin:/bin', TERM: 'dumb' }
  const child = spawn('/usr/bin/script', ['-qefc', command, '/dev/null'], { env })
  let said = ''
  let read = 0
  const hear = (chunk: Buffer): void => {
    said += chunk.toString('utf8')
    for (const [asked, typed] of answers) {
      const at = said.indexOf(asked, read)
      if (at < 0) continue
      read = at + asked.length
      setTimeout(() => child.stdin.write(typed + '\n'), 500)
    }
  }
  child.stdout.on('data', hear)
  child.stderr.on('data', hear)
  const timer = setTimeout(() => child.kill('SIGKILL'), 300_000)
  const code = await new Promise<number>((done) => child.on('close', (status) => done(status ?? -1)))
  clearTimeout(timer)
  console.log(said)
  return { code, said }
}

const refused = await session([['Type "install" to continue: ', 'no']])
assert.equal(refused.code, 1)
assert.match(refused.said, /Nothing was installed\./)
assert(!existsSync('/usr/bin/bwrap'), 'installed without the word')

const accepted = await session([
  ['Type "install" to continue: ', 'install'],
  ['[Y/n]', 'y'],
  ['Type "check" to continue: ', 'check']
])
assert(existsSync('/usr/bin/bwrap'), 'not installed')
assert.match(accepted.said, /\/usr\/bin\/sudo \/usr\/bin\/apt-get install bubblewrap/)
assert.match(accepted.said, /The project builds\./)
assert.equal(accepted.code, 0)
console.log('bubblewrap was installed through setup check, and the build ran in it.')

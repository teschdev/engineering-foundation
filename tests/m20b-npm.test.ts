// SPDX-License-Identifier: MPL-2.0
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import {
  findNpm,
  knownNpm,
  npmArguments,
  runNpm,
  sandboxProgram,
  type NpmRun
} from '../packages/sandbox/src/index.js'

/** M20B, part 5: npm runs apart, with a network to resolve and without one to install. */
const made: string[] = []
function temporary(files: Record<string, string> = {}): string {
  const directory = mkdtempSync(join(tmpdir(), 'eft-npm-'))
  made.push(directory)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(directory, path, '..'), { recursive: true })
    writeFileSync(join(directory, path), content)
  }
  return directory
}

test('knows the releases of npm that can refuse Git', () => {
  expect(['10.9.9', '11.9.9', '11.10.0', '11.21.3', '12.0.0', '13.0.0'].map(knownNpm)).toEqual([
    false, false, true, true, true, false
  ])
  expect(findNpm([temporary()])).toBeNull()
})

test('the arguments keep the network for resolving alone, and hide the project configuration', () => {
  const files = { user: '/u', global: '/g', empty: '/e' }
  const npm = { directory: '/npm', version: '11.21.3' }
  const args = (network: boolean, exists: boolean): string =>
    npmArguments({ directory: '/p', cache: '/c', network }, files, npm, '/node', () => exists).join(' ')
  expect(args(false, true)).toContain('--unshare-all')
  expect(args(false, true)).toMatch(/--offline$/u)
  expect(args(false, true)).toContain('--ro-bind /e /work/.npmrc')
  expect(args(false, false)).not.toContain('/work/.npmrc')
  expect(args(true, true)).not.toContain('--unshare-all')
  expect(args(true, true)).not.toContain('--offline')
  for (const flag of ['--ignore-scripts', '--allow-git=none', '--allow-remote=none'])
    expect(args(true, false)).toContain(flag)
})

// Under CI a machine that cannot run these is a failure, not a reason to skip.
const runs =
  process.env['EFT_REQUIRE_SANDBOX'] === '1' ||
  ('bwrap' in sandboxProgram() && knownNpm(findNpm()?.version ?? '0.0.0'))

describe.skipIf(!runs)('with a registry', { timeout: 120_000 }, () => {
  const packages = new Map<string, { manifest: Record<string, unknown>; tarball: Buffer }>()
  let server: Server
  let registry = ''
  let asked: string[] = []

  function publish(manifest: Record<string, unknown> & { name: string; version: string }): void {
    const source = temporary({
      'package.json': JSON.stringify(manifest),
      'run.js': "require('fs').writeFileSync('ran-' + process.env.npm_lifecycle_event, '')\n"
    })
    const npm = findNpm()!
    const file = execFileSync(
      process.execPath,
      [join(npm.directory, 'bin', 'npm-cli.js'), 'pack', '--ignore-scripts', '--silent'],
      { cwd: source, encoding: 'utf8' }
    ).trim()
    packages.set(manifest.name, { manifest, tarball: readFileSync(join(source, file)) })
  }

  beforeAll(async () => {
    const scripts = { preinstall: 'node run.js', install: 'node run.js', postinstall: 'node run.js' }
    publish({ name: 'noisy', version: '1.0.0', scripts })
    publish({
      name: 'from-git',
      version: '1.0.0',
      dependencies: { hidden: 'git+ssh://git@example.invalid/a/b.git' }
    })
    server = createServer((request, response) => {
      asked.push(request.url!)
      const [, name = '', , file] = decodeURIComponent(request.url!).split('/')
      const found = packages.get(name)
      if (!found) return void response.writeHead(404).end('{}')
      if (file) return void response.writeHead(200).end(found.tarball)
      const { manifest, tarball } = found
      const version = manifest['version'] as string
      response.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          name,
          'dist-tags': { latest: version },
          versions: {
            [version]: {
              ...manifest,
              dist: {
                tarball: `${registry}${name}/-/${name}-${version}.tgz`,
                integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64')
              }
            }
          }
        })
      )
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    registry = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  })
  afterAll(() => {
    server.close()
    for (const directory of made.splice(0)) rmSync(directory, { recursive: true, force: true })
  })
  beforeEach(() => {
    asked = []
  })
  afterEach(() => {
    asked = []
  })

  const manifest = '{\n  "name": "app",\n  "version": "1.0.0"\n}\n'
  const resolve = (directory: string, cache: string, name = 'noisy'): Promise<NpmRun> =>
    runNpm({
      directory,
      cache,
      userConfig: `registry=${registry}\n`,
      command: ['install', '--save-dev', '--save-exact', `${name}@1.0.0`],
      network: true
    })
  const install = (directory: string, cache: string): Promise<NpmRun> =>
    runNpm({ directory, cache, userConfig: `registry=${registry}\n`, command: ['install'], network: false })

  test('resolves apart, then installs without a network, and runs no script', async () => {
    const copy = temporary({ 'package.json': manifest })
    const cache = temporary()
    const resolved = await resolve(copy, cache)
    expect(resolved, resolved.output).toMatchObject({ state: 'passed' })
    expect(asked.length).toBeGreaterThan(0)
    const project = temporary({
      'package.json': readFileSync(join(copy, 'package.json'), 'utf8'),
      'package-lock.json': readFileSync(join(copy, 'package-lock.json'), 'utf8')
    })
    const lock = readFileSync(join(project, 'package-lock.json'))
    asked = []
    const done = await install(project, cache)
    expect(done, done.output).toMatchObject({ state: 'passed' })
    expect(asked).toEqual([])
    expect(readFileSync(join(project, 'package-lock.json'))).toEqual(lock)
    for (const directory of [copy, project]) {
      expect(existsSync(join(directory, 'node_modules/noisy/package.json'))).toBe(true)
      for (const script of ['preinstall', 'install', 'postinstall'])
        expect(existsSync(join(directory, 'node_modules/noisy/ran-' + script))).toBe(false)
      expect(existsSync(join(directory, '.npmrc'))).toBe(false)
    }
  })

  test('cannot fetch while installing, even what the registry has', async () => {
    const copy = temporary({ 'package.json': manifest })
    expect((await resolve(copy, temporary())).state).toBe('passed')
    const project = temporary({
      'package.json': readFileSync(join(copy, 'package.json'), 'utf8'),
      'package-lock.json': readFileSync(join(copy, 'package-lock.json'), 'utf8')
    })
    asked = []
    expect((await install(project, temporary())).state).toBe('failed')
    expect(asked).toEqual([])
  })

  test('fetches nothing from Git', async () => {
    const run = await resolve(temporary({ 'package.json': manifest }), temporary(), 'from-git')
    expect(run.state).toBe('failed')
    expect(run.output).toContain('EALLOWGIT')
  })

  test('reads nothing of the project configuration, and refuses a link there', async () => {
    const elsewhere = 'registry=http://127.0.0.1:1/\nignore-scripts=false\n'
    const copy = temporary({ 'package.json': manifest, '.npmrc': elsewhere })
    const run = await resolve(copy, temporary())
    expect(run, run.output).toMatchObject({ state: 'passed' })
    expect(readFileSync(join(copy, '.npmrc'), 'utf8')).toBe(elsewhere)
    expect(existsSync(join(copy, 'node_modules/noisy/ran-postinstall'))).toBe(false)
    const linked = temporary({ 'package.json': manifest })
    symlinkSync('/etc/hostname', join(linked, '.npmrc'))
    expect(await resolve(linked, temporary())).toMatchObject({ reason: 'npmrc-is-a-link' })
  })
})

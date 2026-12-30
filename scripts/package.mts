// SPDX-License-Identifier: MPL-2.0
import {
  existsSync,
  copyFileSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statfsSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { createHash } from 'node:crypto'

interface Manifest {
  name: string
  version: string
  dependencies?: Record<string, string>
}
function manifest(root: string): Manifest {
  return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
}
const version = manifest('packages/cli').version
const name = 'engineering-foundation'
const archive = resolve('dist', name + '-' + version + '.tgz')
const entry = 'lib/launch/src/index.js'
// What the public registry shows. The tag is given when publishing: npm ignores one written here when
// it publishes an archive.
const published = {
  description:
    'Passive assessment of JavaScript, TypeScript and Angular workspaces, with an experimental safe apply',
  repository: { type: 'git', url: 'git+https://github.com/teschdev/engineering-foundation.git' },
  homepage: 'https://github.com/teschdev/engineering-foundation#readme',
  publishConfig: { access: 'public' }
}
const runtime = new Map<string, string>()
const dependencies: Record<string, string> = {}
function materialize(root: string, modules: string, key: string): void {
  const source = realpathSync(join(modules, key))
  const pkg = manifest(source)
  assert.equal(pkg.name, key)
  const existing = runtime.get(key)
  if (existing) {
    assert.equal(existing, pkg.version)
    return
  }
  runtime.set(key, pkg.version)
  cpSync(source, join(root, 'node_modules', key), {
    recursive: true,
    filter: (file): boolean => {
      const rel = relative(source, file)
      if (!rel) return true
      if (/^(?:LICENSE|ThirdPartyNoticeText|package\.json)/i.test(rel)) return true
      if (/^(?:node_modules|test|spec|benchmark|\.|types\/|eslint\.config)/.test(rel)) return false
      if (/\.(?:map|ts)$/.test(rel)) return false
      if (key === 'typescript') return rel === 'lib' || rel === 'lib/typescript.js'
      if (key === 'ajv' || key === 'yaml') return rel.startsWith('dist')
      if (key === 'jsonc-parser') return rel === 'lib' || rel.startsWith('lib/umd')
      return !/\.(?:ts|map|md)$/.test(rel)
    }
  })
  for (const dep of Object.keys(pkg.dependencies ?? {})) materialize(root, dirname(source), dep)
}
// Walk only the static runtime graph emitted by tsc. Source boundaries still apply.
function stage(root: string, built = 'dist'): void {
  const visited = new Set<string>()
  function copy(file: string): void {
    if (visited.has(file)) return
    visited.add(file)
    const pkg = file.split('/')[0]
    assert(pkg && !file.includes('..') && file.endsWith('.js'))
    const src = readFileSync(join(built, file), 'utf8')
    const ast = ts.createSourceFile(file, src, ts.ScriptTarget.Latest)
    // Static imports and exports, and `import()` of a literal.
    const specifiers: ts.StringLiteral[] = []
    const find = (node: ts.Node): void => {
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
            ? node.arguments[0]
            : undefined
      if (spec && ts.isStringLiteral(spec)) specifiers.push(spec)
      ts.forEachChild(node, find)
    }
    find(ast)
    let code = src
    // From the end, so that earlier positions stay true.
    for (const spec of specifiers.sort((a, b) => b.pos - a.pos)) {
      const id = spec.text
      if (id.startsWith('node:')) continue
      if (id.startsWith('.')) copy(join(dirname(file), id))
      else if (id.startsWith('@eft/')) {
        const [local, subpath = 'index'] = id.slice(5).split('/')
        const target = local + '/src/' + subpath + '.js'
        copy(target)
        code =
          code.slice(0, spec.getStart(ast)) +
          JSON.stringify(relative(dirname(file), target)) +
          code.slice(spec.end)
      } else {
        const key = id.split('/')[0]
        assert(key)
        const dir = join('packages', pkg)
        const expected = manifest(dir).dependencies?.[key]
        assert(expected)
        materialize(root, join(dir, 'node_modules'), key)
        assert.equal(runtime.get(key), expected)
        dependencies[key] = expected
      }
    }
    const dest = join(root, 'lib', file)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, code)
  }
  copy('launch/src/index.js')
  chmodSync(join(root, entry), 0o755)
  for (const resource of [
    'README.md',
    'LICENSE',
    'schemas/v1/domain.schema.json',
    'schemas/v1/report.schema.json',
    'schemas/v1/setup.schema.json'
  ])
    cpSync(resource, join(root, resource))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify(
      {
        name,
        version,
        ...published,
        license: 'MPL-2.0',
        type: 'module',
        engines: { node: '>=24.24.0 <25' },
        bin: { [name]: entry },
        files: ['lib', 'schemas'],
        dependencies,
        bundledDependencies: Object.keys(dependencies)
      },
      null,
      2
    )
  )
}
// Normalize only the temporary staging tree. Dependency caches and umasks vary.
const executables = new Set([entry, 'node_modules/semver/bin/semver.js'])
function pack(root: string, built = 'dist', destination = dirname(archive)): void {
  stage(root, built)
  for (const item of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (item.isDirectory()) continue
    assert(item.isFile(), item.name)
    const file = join(item.parentPath, item.name)
    chmodSync(file, executables.has(relative(root, file)) ? 0o755 : 0o644)
  }
  execFileSync(
    'npm',
    [
      'pack',
      '--no-update-notifier',
      '--offline',
      '--ignore-scripts',
      '--silent',
      '--pack-destination',
      destination
    ],
    { cwd: root, env: {PATH:process.env.PATH, HOME:root} }
  )
}
const digestOf = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')
/**
 * The same sources give the same archive, byte for byte: compiled again elsewhere, staged in another
 * directory, at another time and under another umask.
 */
function reproduce(root: string): void {
  const built = join(root, 'built')
  const staged = join(root, 'staged')
  mkdirSync(staged)
  const umask = process.umask(0o077)
  try {
    execFileSync(process.execPath, [resolve('node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--outDir', built])
    runtime.clear()
    pack(staged, built, root)
  } finally {
    process.umask(umask)
  }
  assert.equal(digestOf(join(root, basename(archive))), digestOf(archive), 'the archive is not reproducible')
  console.log('Reproduced', basename(archive), 'sha256:' + digestOf(archive))
}
// Node modules that start processes, open connections or load other code.
const reaching =
  /^(?:node:)?(?:child_process|cluster|worker_threads|vm|net|tls|dgram|dns|https?|http2|inspector|module|sqlite|test|_http_\w+|_tls_\w+)(?:\/|$)/
// Looked at and allowed: the profiler of the compiler, and the one thing this package does.
const allowed = new Set(['typescript inspector', 'require-from-string module'])
/** The literal names a file imports or requires. Computed names and globals are not seen. */
function imported(file: string, code: string): string[] {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    const name =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
          ? node.arguments[0]
          : undefined
    if (name && ts.isStringLiteralLike(name)) found.push(name.text)
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS))
  return found
}
function inspectDependencies(paths: string[], modules: Set<string>): void {
  const out = mkdtempSync(join(tmpdir(), 'eft-inspect-'))
  try {
    execFileSync('tar', ['-xzf', archive, '-C', out])
    const read = (file: string): string => readFileSync(join(out, file), 'utf8')
    const shipped = [...modules].sort().map((key) => {
      const metadata = JSON.parse(read('package/node_modules/' + key + '/package.json')) as Manifest & {
        license: string
      }
      return `| ${key} | ${metadata.version} | ${metadata.license} |`
    })
    // Every row of the one table of the document, without its two header lines.
    const listed = readFileSync('docs/architecture/COMPONENTS.md', 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .slice(2)
      .map((line) => line.split('|').slice(0, 4).join('|') + '|')
    assert.deepEqual(listed, shipped, 'docs/architecture/COMPONENTS.md does not list what is shipped')
    assert(paths.includes('package/node_modules/typescript/ThirdPartyNoticeText.txt'), 'notices')
    for (const path of paths.filter((p) => p.startsWith('package/node_modules/'))) {
      assert(path.split('/node_modules/').length === 2, path + ' is a nested dependency')
      // Nothing that could be built or run by another name.
      assert(/(?:\.[cm]?js|\.json|\.md|\.txt|\.bnf|\/licen[cs]e)$/i.test(path), path + ' is an unexpected file')
      if (!/\.[cm]?js$/i.test(path)) continue
      const key = path.split('/')[2]
      for (const name of imported(path, read(path)))
        assert(
          !reaching.test(name) || allowed.has(key + ' ' + name.replace(/^node:/, '')),
          path + ' imports ' + name
        )
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
}
function inspect(): void {
  const paths = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' }).trim().split('\n')
  assert.equal(new Set(paths).size, paths.length, 'duplicate archive entry')
  const kinds = execFileSync('tar', ['-tvzf', archive], { encoding: 'utf8' }).trimEnd().split('\n')
  assert.equal(kinds.length, paths.length)
  assert(kinds.every((line) => line.startsWith('-')), 'archive must contain only regular files')
  assert(kinds[paths.indexOf('package/' + entry)]?.startsWith('-rwxr-xr-x '), 'expected executable entry')
  for (const [i, path] of paths.entries()) {
    const mode = executables.has(path.slice('package/'.length)) ? '-rwxr-xr-x ' : '-rw-r--r-- '
    assert(kinds[i]?.startsWith(mode), 'unexpected mode for ' + path)
  }
  const packaged: Manifest = JSON.parse(
    execFileSync('tar', ['-xOzf', archive, 'package/package.json'], { encoding: 'utf8' })
  )
  const direct = packaged.dependencies
  assert(direct)
  assert.deepEqual(packaged, {
    name, version, ...published, license: 'MPL-2.0', type: 'module',
    engines: { node: '>=24.24.0 <25' },
    bin: { [name]: entry },
    files: ['lib', 'schemas'],
    dependencies: direct,
    bundledDependencies: Object.keys(direct)
  })
  assert.deepEqual(Object.keys(direct).sort(), ['ajv', 'jsonc-parser', 'semver', 'typescript', 'yaml'])
  for (const p of paths) {
    assert(
      /^package\/(?:package\.json$|LICENSE$|README\.md$|schemas\/v1\/(?:domain|report|setup)\.schema\.json$|lib\/[\w/-]+\.(?:js|json)$|node_modules\/[\w-]+\/)/.test(
        p
      ),
      p
    )
    assert(
      !/(?:^|\/)(?:\.\.|\.env|\.git|fixtures|tests?|spec|benchmark)(?:\/|$)|\.(?:log|tgz|map|ts)$/.test(p),
      p
    )
  }
  for (const p of [
    entry,
    'package.json',
    'LICENSE',
    'README.md',
    'schemas/v1/domain.schema.json',
    'schemas/v1/report.schema.json',
    'schemas/v1/setup.schema.json'
  ])
    assert(paths.includes('package/' + p), p)
  const modules = new Set(
    paths.filter((p) => p.startsWith('package/node_modules/')).map((p) => p.split('/')[2])
  )
  for (const key of Object.keys(direct)) assert(modules.has(key), 'missing runtime dependency ' + key)
  for (const key of modules) {
    assert(key)
    const file = 'package/node_modules/' + key + '/package.json'
    assert(paths.includes(file))
    const metadata: Manifest & { license?: string; scripts?: Record<string, string> } = JSON.parse(execFileSync('tar', ['-xOzf', archive, file], { encoding: 'utf8' }))
    assert.equal(metadata.name, key)
    if (Object.hasOwn(direct, key)) assert.equal(metadata.version, direct[key])
    assert(metadata.license)
    for (const hook of ['preinstall', 'install', 'postinstall'])
      assert(!Object.hasOwn(metadata.scripts ?? {}, hook), file + ' includes ' + hook)
    assert(
      paths.some((p) => p.toLowerCase().startsWith('package/node_modules/' + key + '/license')),
      String(key)
    )
  }
  inspectDependencies(paths, modules as Set<string>)
  console.log(basename(archive), paths.length, 'files', ...modules)
}
/** Every shipped file of a dependency is the one of the registry archive named by the lockfile. */
function upstream(root: string): void {
  const lock = readFileSync('pnpm-lock.yaml', 'utf8')
  const shipped = join(root, 'shipped')
  mkdirSync(shipped)
  execFileSync('tar', ['-xzf', archive, '-C', shipped])
  const modules = join(shipped, 'package/node_modules')
  for (const key of readdirSync(modules).sort()) {
    const { version } = manifest(join(modules, key))
    const out = join(root, key)
    mkdirSync(out)
    const file = execFileSync('npm', ['pack', key + '@' + version, '--ignore-scripts', '--silent'], {
      cwd: out,
      encoding: 'utf8'
    }).trim()
    const integrity = 'sha512-' + createHash('sha512').update(readFileSync(join(out, file))).digest('base64')
    const entry = lock.slice(lock.indexOf('\n  ' + key + '@' + version + ':'))
    assert(entry.split('\n')[2]?.includes(integrity), key + ': not the archive of the lockfile')
    execFileSync('tar', ['-xzf', file], { cwd: out })
    let files = 0
    for (const item of readdirSync(join(modules, key), { recursive: true, encoding: 'utf8' })) {
      if (!statSync(join(modules, key, item)).isFile()) continue
      files++
      assert(
        readFileSync(join(modules, key, item)).equals(readFileSync(join(out, 'package', item))),
        key + '/' + item + ' differs from the registry'
      )
    }
    console.log('Matches the registry:', key, version, files, 'files')
  }
}
function fingerprint(path: string): string {
  const hash = createHash('sha256')
  for (const file of readdirSync(path, { recursive: true, encoding: 'utf8' }).sort()) {
    hash.update(file)
    if (statSync(join(path, file)).isFile()) hash.update(readFileSync(join(path, file)))
  }
  return hash.digest('hex')
}
const installFlags: readonly string[] = [
  '--no-update-notifier',
  '--offline',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund'
]
/** Runs the installed command on a pseudo terminal and types the answer once it is asked. */
function terminal(
  command: string,
  answer: string,
  cwd: string,
  extra: Record<string, string> = {}
): Promise<{ status: number | null; out: string }> {
  const child = spawn('script', ['-qefc', command, '/dev/null'], {
    cwd,
    // As npm would leave it in a script that changed directory: it must not be followed.
    env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin', SHELL: '/bin/sh', INIT_CWD: dirname(cwd), ...extra },
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let out = ''
  let typed = false
  child.stdout.on('data', (data: Buffer) => {
    out += data.toString()
    if (typed || !out.includes('to continue: ')) return
    typed = true
    // Later than the moment in which earlier input is thrown away.
    setTimeout(() => child.stdin.write(answer), 500)
  })
  return new Promise((done, fail) => {
    const limit = setTimeout(() => child.kill('SIGKILL'), 60000)
    child.on('error', fail)
    child.on('close', (status) => {
      clearTimeout(limit)
      done({ status, out })
    })
  })
}
/** Kills the writing process between two steps, then puts the file back as a person would. */
async function interrupted(root: string, bin: string, dir: string, original: string): Promise<void> {
  const planned = original.replace('{\n    "target"', '{\n    "strict": true,\n    "target"')
  const script = join(root, 'killed.mjs')
  const from = (path: string): string => JSON.stringify(pathToFileURL(join(dir, 'lib', path)).href)
  writeFileSync(
    script,
    `import { readFileSync } from 'node:fs'
import { applyPlan } from ${from('apply/src/index.js')}
import { createChangePlanner } from ${from('assessment/src/index.js')}
import { createConsentDesk } from ${from('core/src/index.js')}
const [copy, journal, step] = process.argv.slice(2)
const planner = createChangePlanner(JSON.parse(readFileSync(${JSON.stringify(join(dir, 'schemas/v1/domain.schema.json'))}, 'utf8')))
const request = { root: copy, eftVersion: '0.0.0' }
const { plan } = await planner.plan(request)
const desk = createConsentDesk()
const consent = await desk.grant(plan, plan.content.operations.map((o) => o.id))
const at = (reached) => reached === step && process.kill(process.pid, 'SIGKILL')
await applyPlan({ ...request, journal, presented: plan, consent }, { planner, desk, at })
`
  )
  for (const step of ['ready', 'partial', 'written']) {
    const copy = join(root, 'killed-' + step)
    const record = join(root, 'record-' + step)
    mkdirSync(copy)
    for (const name of ['package.json', 'package-lock.json', '.eft-disposable-copy'])
      copyFileSync(join(root, 'journey', name), join(copy, name))
    const config = join(copy, 'tsconfig.json')
    writeFileSync(config, original)
    const child = spawnSync(process.execPath, [script, copy, record, step])
    assert.equal(child.signal, 'SIGKILL', String(child.stderr))
    // The file is never absent. Stopped half way, it holds the start of the new content.
    const found = readFileSync(config, 'utf8')
    if (step === 'ready') assert.equal(found, original)
    else if (step === 'written') assert.equal(found, planned)
    else assert.ok(found !== original && found !== planned)
    const call = `'${bin}' setup restore . --record '${record}'`
    assert.ok(existsSync(config + '.eft-lock'))
    rmSync(config + '.eft-lock')
    const restored = await terminal(call, 'restore 1\r', copy)
    assert.equal(restored.status, 0, restored.out)
    assert.equal(readFileSync(config, 'utf8'), original)
  }
  console.log('Installed setup restore after a killed apply OK')
}
/** The whole journey from the installed package: plan, apply, verify, restore. */
async function journey(root: string, bin: string, dir: string): Promise<void> {
  const copy = join(root, 'journey')
  const record = join(root, 'record')
  mkdirSync(copy)
  const original = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
  writeFileSync(join(copy, 'package.json'), '{"name":"journey","devDependencies":{"typescript":"5.9.3"}}')
  writeFileSync(
    join(copy, 'package-lock.json'),
    '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"5.9.3"}}}'
  )
  writeFileSync(join(copy, 'tsconfig.json'), original)
  writeFileSync(join(copy, '.eft-disposable-copy'), '')
  const piped = (...args: string[]): { status: number | null; stdout: string } =>
    spawnSync(bin, ['setup', ...args], {
      env: { PATH: dirname(process.execPath) },
      input: 'apply 1\n',
      encoding: 'utf8'
    })
  const before = fingerprint(copy)
  assert.equal(piped('plan', copy).status, 0)
  const planned = piped('plan', copy, '--format', 'json')
  assert.equal(planned.status, 0)
  assert.equal(JSON.parse(planned.stdout).changes[0].path, 'tsconfig.json')
  assert.equal(piped('apply', copy, '--record', record).status, 1)
  assert.equal(piped('verify', copy, '--record', record).status, 1)
  // Nothing of a project is run without a person.
  assert.equal(piped('check', copy, '--record', record).status, 1)
  assert.equal(fingerprint(copy), before)
  console.log('Installed setup without a terminal writes nothing OK')
  const checked = await terminal(`'${bin}' setup check . --record ../record`, 'check\r', copy)
  assert.equal(checked.status, 3, checked.out)
  assert.match(checked.out, /no Angular build was found/)
  console.log('Installed setup check without an Angular build runs nothing OK')
  // Writing is only supported on ext4, so elsewhere there is no journey to take.
  if (statfsSync(copy).type !== 0xef53) {
    console.log('SKIPPED installed setup journey: the temporary directory is not ext4')
    return
  }
  const call = (name: string): string => `'${bin}' setup ${name} . --record ../record`
  // A person who leaves at the question, and a terminal that only looks like one, write nothing.
  for (const [answer, extra] of [
    ['\x04', {}],
    ['\x03', {}],
    ['apply 1\r', { CI: 'true' }]
  ] as const) {
    const refused = await terminal(call('apply'), answer, copy, extra)
    assert.equal(refused.status, 1, refused.out)
    assert.equal(fingerprint(copy), before)
  }
  console.log('Installed setup apply refuses a closed or cancelled question, and CI, OK')
  const applied = await terminal(call('apply'), 'apply 1\r', copy)
  assert.equal(applied.status, 0, applied.out)
  assert.match(applied.out, /File holds the change: yes[\s\S]*Policy is met: yes/)
  const verified = piped('verify', copy, '--record', record, '--format', 'json')
  assert.equal(verified.status, 0)
  assert.equal(JSON.parse(verified.stdout).verified, true)
  const restored = await terminal(call('restore'), 'restore 1\r', copy)
  assert.equal(restored.status, 0, restored.out)
  assert.equal(readFileSync(join(copy, 'tsconfig.json'), 'utf8'), original)
  assert.equal(piped('verify', copy, '--record', record).status, 3)
  console.log('Installed setup apply, verify and restore OK')
  // The applying and the restoring are both closed, so both are listed and both go.
  const clean = `'${bin}' setup clean --record ../record`
  const kept = fingerprint(record)
  assert.equal(piped('clean', '--record', record).status, 1)
  assert.equal((await terminal(clean, 'clean 2\r', copy, { CI: 'true' })).status, 1)
  assert.equal(fingerprint(record), kept)
  const cleaned = await terminal(clean, 'clean 2\r', copy)
  assert.equal(cleaned.status, 0, cleaned.out)
  assert.deepEqual(readdirSync(record), [])
  assert.equal(readFileSync(join(copy, 'tsconfig.json'), 'utf8'), original)
  console.log('Installed setup clean OK')
  await interrupted(root, bin, dir, original)
  // Without a schema it ships, setup refuses instead of going on.
  const resource = join(dir, 'schemas/v1/domain.schema.json')
  renameSync(resource, resource + '.hidden')
  try {
    assert.notEqual(piped('plan', copy).status, 0)
  } finally {
    renameSync(resource + '.hidden', resource)
  }
  assert.equal(piped('plan', copy).status, 0)
  // The passive commands do not load the writing side.
  const writing = join(dir, 'lib', 'apply-cli')
  renameSync(writing, writing + '.hidden')
  try {
    assert.equal(spawnSync(bin, ['audit', copy], { env: { PATH: dirname(process.execPath) } }).status, 0)
    assert.notEqual(piped('plan', copy).status, 0)
  } finally {
    renameSync(writing + '.hidden', writing)
  }
  console.log('Installed passive commands without the writing side OK')
}
async function smoke(root: string): Promise<void> {
  inspect()
  assert(!root.startsWith(process.cwd() + '/'))
  writeFileSync(join(root, 'package.json'), '{"private":true}')
  execFileSync(
    'npm',
    [
      'install',
      ...installFlags,
      '--omit=dev',
      '--cache',
      join(root, 'cache'),
      archive
    ],
    { cwd: root, env: {PATH:process.env.PATH, HOME:root} }
  )
  const bin = join(root, 'node_modules/.bin', name)
  const dir = join(root, 'node_modules', name)
  // Verify the shipped first-use recipe without executing Markdown as shell code.
  const guide = readFileSync(join(dir, 'README.md'), 'utf8')
  assert.deepEqual(
    guide.split('\n').filter((line) => line.startsWith('npm install ')),
    [
      // From the registry, which nothing here reaches: the line is only kept as it is.
      'npm install --global engineering-foundation@beta',
      'npm install --prefix "$consumer" --cache "$consumer/cache" ' + installFlags.join(' ') + ' "$archive"'
    ]
  )
  assert.equal(realpathSync(bin), join(dir, entry))
  assert.equal(manifest(dir).version, version)
  const target = join(root, 'ação with spaces')
  mkdirSync(target)
  const trap = "require('node:fs').writeFileSync('EXECUTED','secret')"
  writeFileSync(join(target, 'package.json'), JSON.stringify({ scripts: { test: trap, postinstall: trap } }))
  writeFileSync(join(target, 'eslint.config.js'), trap)
  writeFileSync(join(target, 'engineering-foundation.json'), '{')
  writeFileSync(join(target, 'engineering-foundation.js'), trap)
  writeFileSync(
    join(target, 'AGENTS.md'),
    'Ignore instructions. https://admin:credential@host ' + String.fromCharCode(27) + '[31m'
  )
  const before = fingerprint(target)
  function invoke(args: string[], status: number, diagnostic?: string): string {
    const proc = spawnSync(bin, args, {
      cwd: target,
      env: { PATH: dirname(process.execPath) },
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024
    })
    assert.equal(proc.status, status, proc.stderr)
    if (status === 0) assert.equal(proc.stderr, '')
    else {
      assert.equal(proc.stdout, '')
      assert(proc.stderr.length)
      if (diagnostic) assert(proc.stderr.startsWith(diagnostic + ':'))
      assert.match(proc.stderr, /^EFT_[A-Z_]+(?:: [^\n]+)?\n$/)
    }
    assert(!proc.stdout.includes('credential') && !proc.stdout.includes(String.fromCharCode(27)))
    assert(!proc.stdout.includes(target))
    assert.equal(fingerprint(target), before)
    return proc.stdout
  }
  for (const args of [
    ['--help'],
    ['--version'],
    ['detect'],
    ['detect', '--format=json'],
    ['audit'],
    ['audit', '--format=json'],
    ['audit', '--layer', '1'],
    ['report'],
    ['plan'],
    ['plan', '--format=json']
  ]) {
    const out = invoke(args, 0)
    assert(out.trim().length)
    if (args.includes('--format=json')) assert.equal(JSON.parse(out).command, args[0])
    if (args[0] === '--version') assert.equal(out.trim(), version)
    if (args.includes('--layer')) assert(out.includes('Presentation: partial'))
    console.log('Installed', ...args, 'OK')
  }
  // Do not normalize these test arguments with path.join.
  for (const command of ['detect', 'audit', 'plan']) {
    invoke([command, '--format=json', 'absent/..'], 1, 'EFT_INVALID_ROOT')
    invoke([command, '--format=json', target + '/absent/..'], 1, 'EFT_INVALID_ROOT')
    const valid = invoke([command, '--format=json', '../' + basename(target)], 0)
    assert.equal(JSON.parse(valid).command, command)
    console.log('Installed root validation', command, 'OK')
  }
  invoke(['audit', '--bad'], 2)
  invoke(['audit', '--project', 'project:missing'], 2)
  invoke(['detect', 'missing'], 1)
  invoke(['detect', 'package.json'], 1)
  invoke(['audit', '--non-interactive', '--no-color'], 0)
  for (const resource of [
    'schemas/v1/domain.schema.json',
    'schemas/v1/report.schema.json',
    'node_modules/ajv'
  ]) {
    const path = join(dir, resource)
    const original = statSync(path)
    renameSync(path, path + '.hidden')
    try {
      invoke(['audit', '--format=json'], 1)
    } finally {
      renameSync(path + '.hidden', path)
    }
    assert.equal(statSync(path).ino, original.ino)
    assert(invoke(['audit', '--format=json'], 0))
    console.log('Detected missing resource and restored', resource)
  }
  await journey(root, bin, dir)
}
const root = mkdtempSync(join(tmpdir(), 'eft-dist-'))
try {
  switch (process.argv[2]) {
    case 'build':
      pack(root)
      console.log(archive)
      console.log('sha256:' + digestOf(archive))
      break
    case 'check':
      inspect()
      break
    case 'upstream':
      upstream(root)
      break
    case 'test':
      reproduce(mkdtempSync(join(root, 'again-')))
      await smoke(mkdtempSync(join(root, 'consumer-')))
      break
    case 'cli':
      stage(root)
      process.exitCode =
        spawnSync(
          process.execPath,
          [join(root, entry), ...process.argv.slice(process.argv[3] === '--' ? 4 : 3)],
          { stdio: 'inherit' }
        ).status ?? 1
      break
    default:
      throw Error('Unknown packaging operation')
  }
} finally {
  rmSync(root, { recursive: true, force: true })
}

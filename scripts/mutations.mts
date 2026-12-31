// SPDX-License-Identifier: MPL-2.0
// A diagnostic a person runs, never a CI gate. Removes one protection at a time in a copy of the
// checkout and expects a test to fail. Exits 1 when a removal goes unnoticed or no longer applies.
// Usage: node scripts/mutations.mts [part of a name...]
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'

interface Mutation {
  readonly name: string
  readonly file: string
  /** Text that occurs exactly once. */
  readonly find: string
  readonly put: string
}
const of = (file: string, name: string, find: string, put: string): Mutation => ({ name, file, find, put })

const insert = 'packages/core/src/boolean-insert.ts'
const writer = 'packages/infrastructure/src/writer.ts'
const journal = 'packages/infrastructure/src/journal.ts'
const consent = 'packages/core/src/consent.ts'
const apply = 'packages/apply/src/index.ts'
const restore = 'packages/apply/src/restore.ts'
const rederive = 'packages/assessment/src/rederive.ts'
const change = 'packages/core/src/change.ts'
const cli = 'packages/apply-cli/src/index.ts'
const states = 'packages/apply/src/states.ts'
const check = 'packages/core/src/install-check.ts'
const install = 'packages/apply/src/install.ts'
const asking = 'packages/apply-cli/src/install.ts'
const npm = 'packages/sandbox/src/npm.ts'

const mutations: readonly Mutation[] = [
  of(insert, 'size limit before', 'if (input.bytes.byteLength > maxBytes)', 'if (false)'),
  of(insert, 'size limit after', 'if (changed.byteLength > maxBytes)', 'if (false)'),
  of(insert, 'byte order mark', "if (text.startsWith('\\uFEFF'))", 'if (false)'),
  of(insert, 'invalid UTF-8', '{ fatal: true, ignoreBOM: true }', '{ fatal: false, ignoreBOM: true }'),
  of(insert, 'nesting limit', 'if (found.deep)', 'if (false)'),
  of(insert, 'duplicate key', 'if (found.duplicate)', 'if (false)'),
  of(
    insert,
    'a member turned off',
    'current === false || settingMembers[key].some((member) => own(options, member) === false)',
    'current === false'
  ),
  of(insert, 'full template check off', "own(options, 'fullTemplateTypeCheck') === false", 'false'),
  of(insert, 'inherited absence', "  if (inherits) return { proposal: stop('unknown'", "  if (false) return { proposal: stop('unknown'"),
  of(insert, 'solution file', "  if (uncovered) return { proposal: stop('unknown', 'solution-configuration') }\n  const open", '  const open'),
  of(insert, 'shared file', 'if (shared) return', 'if (false) return'),
  of(insert, 'mixed line endings', "(text.includes('\\r\\n') && /(?<!\\r)\\n/u.test(text))", 'false'),
  of(insert, 'effect matches the file', 'derived?.beforeDigest !== effect.beforeDigest || ', ''),
  of(change, 'changes per run', 'placed.length >= maxOperations', 'false'),
  of(change, 'one change per file', 'full || taken.has(file) ||', 'full ||'),
  of(consent, 'consent is spent', '      granted.delete(consent)\n', ''),
  of(consent, 'consent belongs to a plan', 'if (plan.semanticId !== consent.planId)', 'if (false)'),
  of(consent, 'selection is exact', '!chosen.length || wanted.size !== chosen.length || operations.length !== chosen.length', '!chosen.length'),
  of(consent, 'prerequisites', "throw Error('missing-prerequisite')", 'void 0'),
  of(consent, 'restore consent is spent', '!granted.delete(consent)', '!granted.has(consent)'),
  of(rederive, 'plan derived again', 'if (derived.plan.semanticId !== presented.semanticId)', 'if (false)'),
  of(rederive, 'presented plan is checked', '  await checkPlan(presented)\n', ''),
  of(journal, 'an unfinished attempt is not deleted', 'if ([...last.values()].every((state) => settled.includes(state)))\n        settledAttempts', 'if (true)\n        settledAttempts'),
  of(journal, 'what a restoration needs is not deleted', '.filter(({ id }) => !needed.has(id))', ''),
  of(journal, 'closed again before deleting', "if (!closed.has(id)) throw Error('journal-attempt-in-use')", ''),
  of(journal, 'a removal is not read half gone', 'if (isRemoving(entry.name)) continue\n    const attempt', 'const attempt'),
  of(journal, 'only a private record is cleaned', "if (!found.isDirectory() || found.uid !== process.getuid?.() || found.mode & 0o077)\n    throw Error('journal-not-private')\n  return target\n}\n/** The attempt", 'return target\n}\n/** The attempt'),
  of(journal, 'a restore checks what it restores is there', "if (restored && !lstatSync(join(journal, restored, 'intent.json'), { throwIfNoEntry: false }))", 'if (false)'),
  of(journal, 'needed is put back after the renaming', 'if (needed.has(id)) {', 'if (false) {'),
  of(journal, 'only its own folders are swept', 'name.startsWith(removing) && attemptName.test(name.slice(removing.length))', 'name.startsWith(removing)'),
  of(cli, 'no cleaning in CI', "if (io.ci) {\n    io.out(noCi)\n    return 1\n  }\n  if (!io.interactive) {\n    io.out('Refused: cleaning", "if (!io.interactive) {\n    io.out('Refused: cleaning"),
  of(cli, 'a person cleans', "io.out('Refused: cleaning needs a person at an interactive terminal.')\n    return 1", "io.out('')"),
  of(cli, 'exact answer to clean', 'if ((await io.ask(`Type "${words}" to continue: `)) !== words)', 'if (!(await io.ask(`Type "${words}" to continue: `)) && false)'),
  of('packages/core/src/boolean-insert.ts', 'a comma needs a value before it', '(?<![{[,:][ \\t\\r\\n]*)', ''),
  of(writer, 'mount inside the project', 'if (mounts(table).some((mount) => mount.point.startsWith(project + sep)))', 'if (false)'),
  of(writer, 'ext4 only', "!== 'ext4') throw", "!== 'ext4' && false) throw"),
  of(writer, 'path without dots', "if (!name || [...parts, name].some((part) => part === '' || part === '.' || part === '..'))", 'if (!name)'),
  of(writer, 'project replaced', 'if (opened.root !== anchor)', 'if (false)'),
  of(writer, 'no link on the way', 'constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW)\nconst code', 'constants.O_RDONLY | constants.O_DIRECTORY)\nconst code'),
  of(writer, 'lock is exclusive', "closeSync(openSync(within(lock), 'wx', 0o600))", "closeSync(openSync(within(lock), 'w', 0o600))"),
  of(writer, 'plain file only', '      !found.isFile() ||\n', ''),
  of(writer, 'single name', 'found.nlink !== 1 ||', ''),
  of(writer, 'own file', 'found.uid !== process.getuid?.() ||\n      found.gid', 'found.gid'),
  of(writer, 'own group', 'found.gid !== process.getgid?.() ||', ''),
  of(writer, 'writable file', '!(found.mode & 0o200)', 'false'),
  of(writer, 'bytes as planned', "if (!content(handle).equals(expected)) return 'changed'\n        at('ready')", "at('ready')"),
  of(writer, 'checked again before writing', "if (!named(handle) || !content(handle).equals(expected)) return 'changed'", ''),
  of(writer, 'still sound before writing', "return 'changed'\n        sound(fstatSync(handle))", "return 'changed'"),
  of(writer, 'name kept during the write', "if (!named(handle)) return 'occupied'", ''),
  of(writer, 'late write', "return content(handle).equals(next) ? 'replaced' : 'late-write'", "return 'replaced'"),
  of(writer, 'nothing left over', '    ftruncateSync(handle, bytes.length)\n', ''),
  of(writer, 'creating does not overwrite', "handle = openSync(within(name), 'wx', 0o600)", "handle = openSync(within(name), 'w', 0o600)"),
  of(writer, 'folder still in place', 'const same = again.root === anchor && identity(again.handle) === identity(parent)', 'const same = true'),
  of(journal, 'record outside the project', "if (!outside(target, project)) throw Error('journal-inside-project')", ''),
  of(journal, 'record is private', "found.uid !== process.getuid?.() || found.mode & 0o077)\n    throw Error('journal-not-private')\n  return target\n}\n\n/** The project", "false)\n    throw Error('journal-not-private')\n  return target\n}\n\n/** The project"),
  of(journal, 'operations per attempt', '|| wanted.length > maxOperations', ''),
  of(journal, 'size of the originals', '> maxOriginals)\n        throw', '> Infinity)\n        throw'),
  of(journal, 'kept bytes as planned', 'if ((original && (await sha256(original))) !== beforeDigest) throw', 'if (false) throw'),
  of(journal, 'original read back', "if ((await sha256(bytes)) !== found.beforeDigest) throw", 'if (false) throw'),
  of(journal, 'a state is whole or absent', 'publish(join(attempt, name)', 'store(join(attempt, name)'),
  of(journal, 'intended bytes as planned', "if (intended && (await sha256(intended)) !== afterDigest) throw", 'if (false) throw'),
  of(journal, 'intended read back', "if ((await sha256(bytes)) !== found.afterDigest) throw", 'if (false) throw'),
  of(npm, 'install: no scripts', "  '--ignore-scripts',\n", ''),
  of(npm, 'install: nothing from Git', "  '--allow-git=none',\n", ''),
  of(npm, 'install: offline', "...(request.network ? [] : ['--offline'])", '...[]'),
  of(npm, 'install: the project npmrc is hidden', "['--ro-bind', files.empty, '/work/.npmrc']", '[]'),
  of(npm, 'install: a linked npmrc', "return unavailable('npmrc-is-a-link')", 'void 0'),
  of(check, 'install: production stays', "return 'production-changes'", 'void 0'),
  of(check, 'install: no new script', "return 'install-script'", 'void 0'),
  of(check, 'install: unnamed package', "if (!packages[location]) return 'unnamed-package'", "if (!packages[location]) continue"),
  of(check, 'install: other manager', "if (state.otherManager) return 'other-package-manager'", ''),
  of(check, 'install: a credential', "return { refusal: 'registry-needs-credential' }", 'continue'),
  of(asking, 'install: first answer', `if ((await io.ask('Type "yes" to contact them: ')) !== 'yes') return`, `if (!(await io.ask('Type "yes" to contact them: '))) return`),
  of(asking, 'install: second answer', `if ((await io.ask('Type "install" to continue: ')) !== 'install') {`, `if (!(await io.ask('Type "install" to continue: '))) {`),
  of(asking, 'install: a refused resolution goes', 'discardInstall(record, resolution)\n', ''),
  of(install, 'install: an edited file stays', "if (!intended || !halfWritten(found, original, intended)) throw Error('altered-since')", ''),
  of(install, 'install: rules first', "if (needed(subject.root, ['', ...files.map(({ path }) => folderOf(path))])) throw Error('still-loaded')", ''),
  of(install, 'install: only a finished one is complete', "mark(reason ? 'indeterminate' : 'completed')", "mark('completed')"),
  of(install, 'install: a stopped undo is ours', 'other.restorationOf === attempt', 'false'),
  of(install, 'install: a lockfile npm writes again', "if (!same(readProjectFile(store.work, lockfile), project.lock)) return { refusal: 'lockfile-disagrees' }", ''),
  of(install, 'install: packages of the person stay', "if (unnamed) throw Error('unnamed-package')", ''),
  of(install, 'install: a manifest without a name', "return { refusal: 'unnamed-project' }", 'void 0'),
  of(check, 'install: address inside another', "entry['resolved'] === undefined ? entry['inBundle'] !== true : !named(entry['resolved'], registries)", "entry['inBundle'] !== true && !named(entry['resolved'], registries)"),
  of('packages/apply/src/clean.ts', 'install: pending packages are not cleaned', 'if (before && after) for (const id of before) if (!after.has(id)) removeStore(directory, id)', 'if (before && after) for (const id of before) removeStore(directory, id)'),
  of(cli, 'install: no false nothing changed', 'if (codes.every((c) => c === 1)) throw error', 'throw error'),
  of(journal, 'other project', "if (intent.directory !== current.directory) throw Error('journal-other-project')", ''),
  of(journal, 'record moved', "throw Error('journal-moved')", 'void 0'),
  of(apply, 'record place', "  checkRecord(root, request.journal)\n  const { baseline", '  const { baseline'),
  of(apply, 'unresolved attempt', "  if (journal.unresolved().length) throw Error('unresolved-attempt')\n  const prepared", '  const prepared'),
  of(apply, 'stop after a failure', "stopped ||= state !== 'completed'", ''),
  of(apply, 'moved folder', "if (!target.inPlace()) throw Error('moved')", ''),
  of(restore, 'restore checks the record place', "  checkRecord(root, directory)\n  const journal = openJournal(directory", '  const journal = openJournal(directory'),
  of(restore, 'altered file is left', "if (operation.state === 'completed') throw Error('altered-since')", ''),
  of(restore, 'found as consented', "if (found !== granted.found) throw Error('altered-since')", ''),
  of(restore, 'half written only while unfinished', 'if (open.includes(operation.state)) {', 'if (true) {'),
  of(restore, 'a half written restoration is kept', "if (await holdsHalfWritten(looked, target)) throw Error('restore-the-change-first')", ''),
  of(restore, 'writes over what was judged', "const current = found === 'missing' ? undefined : bytes", "const current = found === 'missing' ? undefined : target.read()"),
  of(states, 'half written from the right bytes', 'return tail <= head', 'return true'),
  of(restore, 'restoration as consented', 'granted.attempt !== subject.attempt || granted.operationId !== subject.operationId', 'false'),
  of(cli, 'no writing in CI', "  if (io.ci) {\n    io.out(noCi)\n    return 1\n  }\n  if (!io.interactive) {\n    io.out('Refused: applying", "  if (!io.interactive) {\n    io.out('Refused: applying"),
  of(cli, 'a person applies', "  if (!io.interactive) {\n    io.out('Refused: applying", "  if (false) {\n    io.out('Refused: applying"),
  of(cli, 'exact answer', 'if ((await io.ask(`Type "${phrase}" to continue: `)) !== phrase)', 'if (!(await io.ask(`Type "${phrase}" to continue: `)) && false)'),
  of(cli, 'a person restores', "io.out('Refused: restoring needs a person at an interactive terminal.')\n    return 1", "io.out('')"),
  of(cli, 'terminal control characters', "text.replace(/[\\p{Cc}\\p{Cf}]/gu, '?')", 'text')
]

const checkout = resolve('.')
const scratch = mkdtempSync(join(tmpdir(), 'eft-mutations-'))
const copy = join(scratch, 'copy')
cpSync(checkout, copy, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (path) => !['.git', 'dist'].includes(relative(checkout, path).split(sep)[0]!)
})

function suite(): { passed: boolean; failed: string | null } {
  // The enforcement tests are about lint and boundaries, not about the protections removed here.
  const child = spawnSync(
    'corepack',
    ['pnpm', 'test', '--bail=1', '--exclude', 'tests/enforcement.test.ts'],
    {
      cwd: copy,
      encoding: 'utf8',
      timeout: 600000,
      maxBuffer: 64 * 1024 ** 2,
      env: { ...process.env, NO_COLOR: '1' }
    }
  )
  // Only a failed test counts. A file that does not load proves nothing about a protection.
  const failed = /(?:×|FAIL) +(tests\/\S+ > .+?)(?: +\d+ms)?$/mu.exec(child.stdout + child.stderr)?.[1] ?? null
  return { passed: child.status === 0, failed }
}

const parts = process.argv.slice(2)
const wanted = mutations.filter((m) => !parts.length || parts.some((part) => m.name.includes(part)))
let bad = 0
try {
  const clean = suite()
  if (!clean.passed) throw Error('The copy does not pass before any removal: ' + clean.failed)
  for (const { name, file, find, put } of wanted) {
    const path = join(copy, file)
    const source = readFileSync(path, 'utf8')
    let result = 'does not apply'
    if (source.split(find).length === 2) {
      writeFileSync(path, source.replace(find, () => put))
      const run = suite()
      writeFileSync(path, source)
      result = run.passed ? 'NOT NOTICED' : run.failed ? 'noticed: ' + run.failed : 'no test ran'
    }
    if (!result.startsWith('noticed')) bad++
    console.log(`| ${file.replace('packages/', '')} | ${name} | ${result.replaceAll('|', '/')} |`)
  }
  console.log(`${wanted.length - bad} of ${wanted.length} removals noticed`)
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
if (bad) process.exitCode = 1

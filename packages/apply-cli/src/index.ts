// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs'
import { isAbsolute, sep } from 'node:path'
import { parseArgs } from 'node:util'
import {
  applyPlan,
  earlierState,
  listRestorable,
  preflight,
  removeAttempts,
  inspectInstall,
  checkWritable,
  checkRecord,
  restore,
  uninstall,
  surveyRecord,
  verify,
  type ApplyReport,
  type Earlier,
  type Restorable,
  type Verification
} from '@eft/apply'
import { createBaselines, createChangePlanner, type ChangePlanner } from '@eft/assessment'
import { createConsentDesk, createRestoreDesk, type ChangePlan } from '@eft/core'
import type { Cap } from '@eft/sandbox'
import { build, system, usableName, type Application, type Builder } from './check.js'
import { byHand, dependencyOf, install, sandboxed, type Installer } from './install.js'
import { planDocument, verifyDocument } from './json.js'

export interface Terminal {
  readonly cwd: string
  readonly version: string
  /** How the person calls this command, for the usage text. */
  readonly command?: string
  /** Both directions are a terminal, so a person can read the question and answer it. */
  readonly interactive: boolean
  /** An automated environment. Nothing is written there, even on a simulated terminal. */
  readonly ci: boolean
  domain(): object
  out(text: string): void
  /** Where a refusal goes when the output has to stay readable by a program. */
  error(text: string): void
  ask(question: string): Promise<string>
  /** Builds the project, isolated. Replaced in tests. */
  readonly builder?: Builder
  /** Installs packages, isolated. Replaced in tests. */
  readonly installer?: Installer
}
const noCi = 'Refused: nothing is written in CI. Run this on your own machine.'
/** 0 done, 1 refused with nothing changed, 2 wrong usage, 3 something incomplete or uncertain. */
export type ExitCode = 0 | 1 | 2 | 3

const usage = (command: string): string =>
  [
    'Engineering Foundation — safe apply (experimental)',
    `  ${command} plan    [directory]                    Show what would change. Writes nothing.`,
    `  ${command} apply   [directory] --record <folder>  Ask, then apply.`,
    `  ${command} verify  [directory] --record <folder>  Say whether the last apply took effect.`,
    `  ${command} restore [directory] --record <folder>  Ask, then put one file back.`,
    `  ${command} check   [directory] --record <folder>  Ask, then run the Angular build, isolated.`,
    `  ${command} clean   --record <folder>              Ask, then delete the closed records.`,
    'The directory is on Linux ext4. It needs no Git, and EFT never runs it.',
    'The record folder is outside the project and any Git repository, and keeps the original files.',
    'apply, restore, clean and check ask a person, and refuse to run in CI.',
    'check runs code of the project, inside bubblewrap. No other command runs any.',
    'plan and verify accept --format json (urn:eft:setup:v1).'
  ].join('\n')

const reasons: Record<string, string> = {
  'home-unknown':
    'The HOME variable names no directory, and EFT needs it to check where the record folder is.',
  'journal-inside-repository': 'The record folder is inside a Git repository. Choose one outside any.',
  'unsupported-platform': 'Writing is only supported on Linux.',
  'unsupported-filesystem': 'Writing is only supported on ext4.',
  'leftover-file': 'A file ending in .eft-new is left from an earlier creation. Run restore, or delete it.',
  'still-loaded': 'An ESLint configuration beside it still loads it. Restore that change or remove the line.',
  'destination-exists': 'A file EFT would create is already there.',
  'mount-inside-project': 'A directory is mounted inside the project.',
  'unresolved-attempt': 'An earlier attempt on this project is unresolved. Run restore to settle it.',
  'restore-the-change-first':
    'A restore of this file stopped half way. Restore the change itself, which puts the file right.',
  'target-locked': 'A file is locked. Make sure nothing is running, then remove its .eft-lock file.',
  'unsafe-target': 'A file is not a plain, writable file of yours with a single name.',
  'stale-or-altered-plan': 'The project changed after the plan was shown. Run the command again.',
  'journal-inside-project': 'The record folder has to be outside the project.',
  'journal-not-private': 'The record folder has to be yours alone (chmod 700).',
  'altered-since': 'The file changed since. It is left as it is.',
  'no-record': 'The record folder does not exist.',
  'nothing-to-restore': 'There is nothing left to restore there. Something else may have just done it.',
  'journal-original-mismatch': 'The kept original is not the one recorded. Nothing is written from it.',
  'journal-damaged': 'The record is damaged.',
  'unnamed-project': 'package.json has no name, and npm would name the lockfile after another folder',
  'too-large': 'package-lock.json is too large for the record to keep',
  'journal-too-large': 'the files are too large for the record',
  'altered-by-installation': 'npm changed package.json or the lockfile while installing',
  'npm-failed': 'npm did not finish',
  'npm-unknown': 'no npm 11.10 or later is beside this Node',
  'unexpected-change': 'npm changed more than the one dependency',
  'production-changes': 'it would change the version of a production dependency',
  'install-script': 'a package it would install needs an install script',
  'registry-unreadable': 'the registry lines of .npmrc cannot be read as plain addresses',
  'registry-needs-credential': 'the registry needs a credential, and EFT passes none on',
  'local-dependency-outside': 'a local dependency is outside the project',
  'outside-registry': 'a dependency comes from Git or from outside the named registries',
  'patched-packages': 'packages are patched after installation',
  'other-package-manager': 'the project uses another package manager, which can run code while installing',
  'unnamed-package': 'node_modules holds a package or link that the lockfile does not name',
  'not-installed-as-locked': 'node_modules does not match package-lock.json; run npm install first',
  'lockfile-disagrees': 'package-lock.json disagrees with a package.json; run npm install first',
  'lockfile-version': 'package-lock.json is not of version 3, which npm 7 and later write',
  'no-lockfile': 'there is no package-lock.json',
  'journal-parent-missing': 'The folder that is to hold the record folder does not exist.',
  'invalid-root': 'The directory does not exist, or its path goes through a link.',
  'unrecognized-workspace': 'No supported project was found in this directory.',
  'nothing-to-verify': 'No applied change of this project is recorded there.',
  'journal-other-project': 'That attempt is about another project.',
  'journal-note-mismatch': 'The kept earlier reading is not the one recorded. Nothing is compared with it.',
  'no-earlier-reading': 'no reading from before the change was kept'
}
// Paths come from the project being read, so nothing they hold may drive the terminal.
const printable = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, '?')

function describe(plan: ChangePlan): string[] {
  const { operations, intents } = plan.content
  const lines = operations.length
    ? [`${operations.length} change(s) proposed:`]
    : ['No change can be applied automatically.']
  for (const { preview } of operations) lines.push(...shownChange(preview))
  const planned = new Set(operations.map((o) => o.id))
  const others = intents.filter((i) => i.operationId === null || !planned.has(i.operationId))
  const named = ({ target }: (typeof others)[number]): string =>
    `${target.capabilityId} (${printable(target.scope.kind === 'project' ? target.scope.projectId : 'workspace')})`
  const waiting = others.filter((i) => i.deferred)
  if (waiting.length) lines.push('Waiting for another run (one change per file, at most 16 per run):')
  for (const intent of waiting) lines.push('  ' + named(intent))
  const left = others.filter((i) => !i.deferred)
  if (left.length) lines.push('Left for you:')
  for (const intent of left) lines.push(`  ${intent.classification}: ${named(intent)}`)
  if (left.some((i) => i.target.capabilityId === 'quality.lint' && i.classification === 'manual'))
    lines.push(
      'To require a reason on every eslint-disable yourself: install ' +
        '@eslint-community/eslint-plugin-eslint-comments and run plan again, or enable its',
      'require-description rule in your ESLint configuration.'
    )
  return lines
}

/** One operation as the person will see it in the file. */
function shownChange(preview: ChangePlan['content']['operations'][number]['preview']): string[] {
  if ('name' in preview)
    return [
      `  ${printable(preview.path)}`,
      `    + ${printable(`"devDependencies": { "${preview.name}": "${preview.version}" }`)}`,
      `    Risk: ${preview.risk}`
    ]
  if ('addedLine' in preview)
    return [
      `  ${printable(preview.path)}:${preview.line}`,
      ...(preview.before === false ? [`    - ${printable(`"${preview.key.split('.')[1]!}": false`)}`] : []),
      `    + ${printable(preview.addedLine.trim())}`,
      ...(preview.usedBy ? [`    Used by: ${preview.usedBy.map(printable).join(', ')}`] : []),
      `    Risk: ${preview.risk}`
    ]
  if ('addedLines' in preview)
    return [
      `  ${printable(preview.path)}:${preview.line}`,
      ...preview.addedLines.map((line) => `    + ${printable(line)}`),
      `    Risk: ${preview.risk}`
    ]
  return [
    `  new file ${printable(preview.path)}`,
    ...preview.content.trimEnd().split('\n').map((line) => `    + ${printable(line)}`)
  ]
}

/** What is accepted or refused together: an operation and everything it needs or that needs it. */
function units(plan: ChangePlan): ChangePlan['content']['operations'][] {
  const groups: ChangePlan['content']['operations'][number][][] = []
  for (const operation of plan.content.operations) {
    const group = groups.find((g) => g.some((o) => operation.requires.includes(o.id)))
    if (group) group.push(operation)
    else groups.push([operation])
  }
  return groups
}

function outcome(report: ApplyReport): { lines: string[]; code: ExitCode } {
  const lines = ['Result:']
  for (const { path, state, reason, written, locked, created } of report.operations) {
    lines.push(`  ${state}: ${printable(path)}${reason ? ` (${printable(reason)})` : ''}`)
    if (written && !created) lines.push('    The original is kept in the record folder.')
    if (locked) lines.push(`    Still locked: ${printable(path)}.eft-lock`)
  }
  if (!report.recorded) lines.push('The record could not be completed.')
  const states = report.operations.map((o) => o.state)
  const clean = report.recorded && !report.operations.some((o) => o.locked)
  if (clean && states.every((s) => s === 'completed')) return { lines, code: 0 }
  const untouched = states.every((s) => s === 'failed' || s === 'not-started')
  return { lines, code: clean && untouched ? 1 : 3 }
}

const unsettled: readonly string[] = ['pending', 'prepared', 'indeterminate']

/** The three answers, kept apart so that a good one does not hide a bad one. */
function findings(result: Verification): string[] {
  const where = (scope: Verification['operations'][number]['scope']): string =>
    scope === null ? '' : printable(scope.kind === 'project' ? scope.projectId : 'workspace')
  const lines = ['', 'Verification (reading only: nothing was built or tested):']
  for (const { path, recorded, file, setting, capabilityId, scope } of result.operations) {
    lines.push(`  ${printable(path)}${recorded === 'completed' ? '' : ` (recorded as ${recorded})`}`)
    lines.push(`    File holds the change: ${file}`)
    lines.push(`    Policy is met: ${setting}${capabilityId ? ` (${capabilityId}, ${where(scope)})` : ''}`)
    if (capabilityId === 'quality.lint')
      lines.push('    EFT does not run your linter: run it to see the rule at work.')
  }
  if (result.changed === null)
    lines.push(
      `Audit before and after cannot be compared: ${reasons[result.incomparable!] ?? printable(result.incomparable!)}.`
    )
  else if (!result.changed.length) lines.push('No policy decision differs from before the change.')
  else {
    lines.push('Policy decisions that differ from before the change:')
    for (const { capabilityId, scope, before, after } of result.changed)
      lines.push(`  ${capabilityId} (${where(scope)}): ${before ?? 'absent'} -> ${after ?? 'absent'}`)
  }
  if (result.operations.some((o) => unsettled.includes(o.recorded)))
    lines.push('This attempt is unsettled and blocks the next apply. Run restore to settle it.')
  // Without an earlier reading it is already said that nothing can be compared.
  if (result.partial && result.changed !== null)
    lines.push('Part of the project was not read, so a difference may go unseen.')
  return lines
}

const cannot: Record<string, string> = {
  'unsupported-platform': 'the sandbox needs Linux',
  'unsupported-architecture': 'the sandbox is only for x86-64 and arm64',
  'runs-as-root': 'it is not run as root; use an ordinary user',
  'bubblewrap-missing': 'bubblewrap is not installed',
  'sandbox-cannot-start':
    'the sandbox did not start; bubblewrap 0.8 or later is needed, and the system has to allow it',
  'bubblewrap-too-old':
    'the bubblewrap installed is older than 0.8, the oldest that works; Ubuntu 22.04 and RHEL 9 ship 0.6',
  'user-namespaces-restricted':
    'this system restricts user namespaces with AppArmor, as Ubuntu 24.04 does, so bubblewrap cannot ' +
    'make the sandbox; the README says what an administrator can do',
  'special-file': 'the project holds something that is not a file, a folder or a link',
  'link-outside-project': 'the project holds a link that leads outside it',
  'project-too-large': 'the project is too large to copy',
  'timed-out': 'the build did not finish in time',
  'unusual-name': 'its name cannot be given to the Angular CLI',
  'nothing-to-build':
    'no project with a build target was read from angular.json, which has to be a plain file of at most 1 MiB',
  interrupted: 'it was interrupted',
  'build-killed':
    'the build was ended by the system, for instance for lack of memory or for reaching its limit',
  'no-angular-build': 'no Angular build was found here; run npm install, and check for angular.json'
}

/** Installs only what the person was shown and agreed to. */
async function installBubblewrap(
  builder: Builder,
  io: Terminal,
  need = 'to run the build isolated',
  again = 'check'
): Promise<boolean> {
  const command = builder.installCommand()
  if (!command) {
    io.out(`Install bubblewrap with the package manager of your system, then run ${again} again.`)
    return false
  }
  io.out(`bubblewrap is needed ${need}, and is not installed. To install it, EFT runs:`)
  io.out('    ' + command.join(' '))
  io.out('This changes your system. sudo asks for your password.')
  if ((await io.ask('Type "install" to continue: ')) !== 'install') {
    io.out('Nothing was installed.')
    return false
  }
  if (builder.install(command)) return true
  io.out('The installation did not finish.')
  return false
}

/**
 * Builds the project without the changes EFT made and with them, and says which of the two builds.
 * Nothing in the project is written.
 */
async function compile(command: Command, io: Terminal): Promise<ExitCode> {
  const { root, record } = command
  if (io.ci) {
    io.out(noCi.replace('nothing is written', 'no project is built'))
    return 1
  }
  if (!io.interactive) {
    io.out('Refused: building the project needs a person at an interactive terminal.')
    return 1
  }
  checkRecord(root, record!)
  const builder = io.builder ?? system
  const unknown = (reason: string): ExitCode => {
    io.out(`Could not check: ${cannot[reason] ?? printable(reason)}.`)
    return 3
  }
  if (!builder.hasBuild(root)) return unknown('no-angular-build')
  // Read before anything is installed, so that a record that is refused is refused first.
  await earlierState(root, record!)
  const missing = builder.unavailable()
  if (missing === 'bubblewrap-missing') {
    if (!(await installBubblewrap(builder, io))) return 1
  } else if (missing) return unknown(missing)
  const { built: applications, without } = builder.projects(root)
  if (!applications.length) return unknown('nothing-to-build')
  const several = applications.length > 1
  const cap = await builder.cap()
  const limit = cap ? `${cap.memoryBytes / 1024 ** 3} GiB of memory and ${cap.processes} processes` : ''
  // The sandbox warnings come last, so that a long list does not push them off the screen.
  io.out(
    [
      `Directory: ${printable(root)}`,
      ...(several
        ? [
            `${applications.length} projects are built one after the other: ` +
              `${listed(applications.map(({ name }) => name))}.`,
            'Each is built by itself: one that imports a library of the workspace uses the built files the ' +
              'library has in the folder.'
          ]
        : []),
      ...(without.length ? [`Not built, having no build target: ${listed(without)}.`] : []),
      'This runs the Angular build of the project, which is code of the project, inside a sandbox:',
      '  - it gets a temporary copy, with no network and none of your files outside it;',
      cap
        ? `  - it can use at most ${limit}. Processors are not limited.`
        : '  - memory and processes are not limited here, as no limit could be set (it takes a systemd user ' +
          'session), so a hostile build can slow or stop the machine.'
    ].join('\n')
  )
  if ((await io.ask('Type "check" to continue: ')) !== 'check') {
    io.out('Nothing was run.')
    return 1
  }
  // Read after the answer: the person may have edited a file while the question was open.
  const earlier = await earlierState(root, record!)
  const same = (state: Earlier): string => JSON.stringify([state.files, state.edited])
  const answers: Answered[] = []
  for (const [index, application] of applications.entries()) {
    const name = shown(application.name)
    const of = several ? `${name}: ` : ''
    if (several) io.out(`(${index + 1} of ${applications.length}) ${name}`)
    const answer = await compare(builder, io, root, earlier, application, cap, of)
    if ('reason' in answer)
      io.out(`${of}Could not check: ${cannot[answer.reason] ?? printable(answer.reason)}.`)
    answers.push({ application, of, answer })
    // What stops one for reasons of the machine or the project stops them all. The answers stay.
    if ('reason' in answer && !ofOneBuild.includes(answer.reason)) break
  }
  if (same(await earlierState(root, record!)) !== same(earlier)) {
    io.out('Could not check: a file EFT changed was edited while the project was being built. Run it again.')
    return 3
  }
  for (const path of earlier.edited)
    io.out(`Not compared: ${printable(path)} was edited after EFT changed it.`)
  const answered = answers.flatMap(({ application, of, answer }) =>
    'reason' in answer ? [] : [{ application, of, ...answer }]
  )
  if (answered.length && !earlier.files.length && !earlier.edited.length)
    io.out(`No change by EFT to this project is recorded in ${printable(record!)}: nothing to compare.`)
  for (const { application, of, before, after } of answered) {
    const builds = after.state === 'passed'
    let line: string
    if (!earlier.files.length && !earlier.edited.length)
      line = builds
        ? 'The project builds. Run check again after apply to compare.'
        : 'The project does not build.'
    else if (!before)
      line = builds ? 'The project builds as it is now.' : 'The project does not build as it is now.'
    else if (builds)
      line =
        before.state === 'passed'
          ? 'Still builds: with and without the changes.'
          : 'Builds with the changes, and did not without them.'
    else
      line =
        before.state === 'passed'
          ? 'Stopped building: it builds without the changes and not with them. Fix the code, or run restore.'
          : 'Did not build before the changes, and does not with them.'
    if (!builds) for (const row of after.output.trimEnd().split('\n').slice(-30)) io.out('  | ' + row)
    // Said even when it built without the changes: the limit can be what stopped it with them.
    if (!builds && cap) io.out(`The build had at most ${limit}: one that needs more fails here.`)
    if (!builds && before?.state !== 'passed')
      io.out(
        'A build that needs the network, or files outside the project, fails here even if it works for you.'
      )
    io.out(
      of +
        (application.production
          ? 'Built for production, without downloading fonts.'
          : 'No production configuration was found in angular.json: this was the default build.')
    )
    io.out(of + line)
  }
  if (earlier.attempt && answered.length)
    try {
      earlier.keep(
        JSON.stringify({
          eftVersion: io.version,
          applications: applications.map(({ name }, index) => {
            const answer = answers[index]?.answer
            if (!answer) return { name, reason: 'not-run' }
            if ('reason' in answer) return { name, reason: answer.reason }
            return { name, before: answer.before?.state ?? null, after: answer.after.state }
          })
        })
      )
    } catch {
      io.out('The answer could not be kept in the record folder.')
    }
  return answered.length === applications.length && answered.every((a) => a.after.state === 'passed') ? 0 : 3
}

type Built = Awaited<ReturnType<typeof build>>
type Comparison = { before: Built | null; after: Built } | { reason: string }
interface Answered {
  readonly application: Application
  readonly of: string
  readonly answer: Comparison
}
const ofOneBuild: readonly string[] = ['timed-out', 'build-killed', 'unusual-name']

/** A name that is not a plain one is quoted, so that it does not read as the words of EFT. */
const shown = (name: string): string => (usableName(name) ? name : JSON.stringify(printable(name)))
const listed = (names: readonly string[]): string =>
  names.slice(0, 20).map(shown).join(', ') + (names.length > 20 ? ` and ${names.length - 20} more` : '')

/** One application, without the changes of EFT when there are any to compare, and with them. */
async function compare(
  builder: Builder,
  io: Terminal,
  root: string,
  earlier: Earlier,
  application: Application,
  cap: Cap | null,
  of: string
): Promise<Comparison> {
  if (!usableName(application.name)) return { reason: 'unusual-name' }
  const comparable = earlier.files.length > 0 && !earlier.edited.length
  const before = comparable ? await build(builder, io, root, earlier.files, application, cap, of) : null
  if (before && before.state === 'unavailable') return { reason: before.reason }
  const after = await build(builder, io, root, [], application, cap, of)
  if (after.state === 'unavailable') return { reason: after.reason }
  return { before, after }
}

/** Zero only when every file is recorded as completed, holds its change and meets its policy. */
async function check(command: Command, io: Terminal, attempt?: string): Promise<ExitCode> {
  const { json } = command
  const result = await verify(
    {
      root: command.root,
      journal: command.record!,
      eftVersion: io.version,
      ...(attempt ? { attempt } : {})
    },
    { baselines: createBaselines(io.domain()) }
  )
  // A lint rule is configuration as code, which is read and never run: the file is all there is to check.
  const done = result.operations.every(
    (o) =>
      o.recorded === 'completed' &&
      o.file === 'yes' &&
      (o.setting === 'yes' || (o.setting === 'unknown' && o.capabilityId === 'quality.lint'))
  )
  if (json) io.out(verifyDocument(result, done, io.version))
  else for (const line of findings(result)) io.out(line)
  return done ? 0 : 3
}

const actions: Record<NonNullable<Restorable['found']>, string> = {
  applied: 'put the original back',
  partial: 'put the original back over a write that stopped half way',
  missing: 'create the missing file again from the original',
  created: 'remove the file EFT created',
  original: 'mark as settled, the file already holds the original',
  altered: 'mark as settled, the file was changed since and is not written',
  untouched: 'mark as settled, the file is not written',
  installed: 'put package.json and the lockfile back and remove the added packages, without network'
}

async function putBack(command: Command, io: Terminal): Promise<ExitCode> {
  const { root, record } = command
  if (io.ci) {
    io.out(noCi)
    return 1
  }
  if (!io.interactive) {
    io.out('Refused: restoring needs a person at an interactive terminal.')
    return 1
  }
  if (!existsSync(record!)) throw Error('no-record')
  const { entries, stuck } = await listRestorable(root, record!)
  const choices = entries.filter((entry) => entry.found !== null)
  for (const { path, blocked } of entries.filter((entry) => entry.found === null))
    if (blocked === 'target-locked')
      io.out(
        `Locked: ${printable(path)}. Make sure nothing is running, remove its .eft-lock file and run restore again.`
      )
    else if (blocked === 'altered-since' && choices.some((entry) => entry.path === path))
      io.out(`Not yet available: an earlier change to ${printable(path)}. Restore the newer one first.`)
    else io.out(`Not available: ${printable(path)}. ${reasons[blocked!] ?? printable(blocked!)}`)
  for (const { directory, reason } of stuck)
    io.out(
      reason === 'unreadable'
        ? `This record cannot be read and blocks apply: ${printable(directory)}. Look at it, and move it out of the record folder if nothing needs it.`
        : `This record is about a directory above or below this one and blocks apply: ${printable(directory)}. Run restore there.`
    )
  if (!choices.length) {
    if (entries.length || stuck.length) return 1
    io.out('Nothing to restore.')
    return 0
  }
  for (const [index, { path, createdAt, found }] of choices.entries())
    io.out(`  ${index + 1}. ${printable(path)}, ${createdAt.toISOString()}: ${actions[found!]}`)
  const answer = await io.ask('Type "restore <number>" to continue: ')
  const chosen = choices.find((_, index) => answer === `restore ${index + 1}`)
  if (!chosen) {
    io.out('Nothing was changed.')
    return 1
  }
  const { attempt, operationId, found } = chosen
  const desk = createRestoreDesk()
  const consent = desk.grant({ attempt, operationId, found: found! })
  if (found === 'installed') {
    const installer = io.installer ?? sandboxed
    const missing = installer.unavailable()
    if (missing) {
      io.out(`Nothing was changed. Packages cannot be removed here: ${reasons[missing] ?? cannot[missing] ?? missing}.`)
      return 1
    }
    const undone = await uninstall({ root, journal: record!, attempt }, consent, { desk, npm: installer.npm })
    for (const line of undone.output.trimEnd().split('\n').slice(-20))
      if (line) io.out('  | ' + printable(line))
    io.out(`${undone.state}: the packages of ${printable(undone.path)}${undone.reason ? ` (${printable(undone.reason)})` : ''}`)
    if (!undone.recorded) io.out('The record could not be completed.')
    if (undone.state === 'indeterminate') io.out('Run restore again to finish.')
    return undone.state === 'restored' && undone.recorded ? 0 : 3
  }
  const result = await restore({ root, journal: record!, attempt, operationId }, consent, { desk })
  io.out(`${result.state}: ${printable(result.path)}${result.reason ? ` (${printable(result.reason)})` : ''}`)
  if (result.replaced) io.out('  The replaced content is kept in the record folder.')
  if (result.locked) io.out(`  Still locked: ${printable(result.path)}.eft-lock`)
  if (!result.recorded) io.out('The record could not be completed.')
  if (!result.recorded || result.locked || result.state === 'indeterminate') return 3
  return result.state === 'failed' ? 1 : 0
}

/** Deletes the records with nothing left to do, about any directory, with their kept originals. */
async function clean(command: Command, io: Terminal): Promise<ExitCode> {
  const record = command.record!
  if (io.ci) {
    io.out(noCi)
    return 1
  }
  if (!io.interactive) {
    io.out('Refused: cleaning needs a person at an interactive terminal.')
    return 1
  }
  const incomplete = 'Some could not be deleted. They can no longer be restored. See the record folder.'
  // What an interrupted run left is finished first: it was confirmed then, and what a restore
  // needs is put back.
  const swept = removeAttempts(record, [])
  if (swept.left) io.out(incomplete)
  const { closed, kept, unreadable } = surveyRecord(record)
  for (const { createdAt, project, paths } of closed)
    io.out(`  ${createdAt.toISOString()}  ${printable(project)}: ${paths.map(printable).join(', ')}`)
  if (kept) io.out(`Kept, because something is unfinished: ${kept}. Run restore on the copy it is about.`)
  for (const path of unreadable) io.out(`Kept, because it cannot be read: ${printable(path)}`)
  if (!closed.length) {
    if (!swept.left) io.out('Nothing to delete.')
    return swept.left ? 3 : 0
  }
  io.out(
    'Deleting cannot be undone: what is listed above can no longer be restored or verified, and its kept files go with it.'
  )
  const words = `clean ${closed.length}`
  if ((await io.ask(`Type "${words}" to continue: `)) !== words) {
    io.out('Nothing was changed.')
    return 1
  }
  const { removed, left } = removeAttempts(
    record,
    closed.map((attempt) => attempt.id)
  )
  io.out(`Deleted: ${removed}.` + (left ? ` Left: ${left}.` : ''))
  if (left) io.out('What was left is in the record folder. Run clean again.')
  return left ? 3 : 0
}

interface Command {
  readonly name: 'plan' | 'apply' | 'restore' | 'verify' | 'clean' | 'check'
  readonly root: string
  readonly record: string | undefined
  /** Only plan and verify: the commands that ask nothing. */
  readonly json: boolean
}
const names = ['plan', 'apply', 'restore', 'verify', 'clean', 'check'] as const
const isName = (name: string | undefined): name is Command['name'] =>
  (names as readonly (string | undefined)[]).includes(name)
function parse(args: readonly string[], cwd: string): Command | null {
  const absolute = (path: string): string =>
    isAbsolute(path) ? path : path === '.' ? cwd : cwd + (cwd.endsWith(sep) ? '' : sep) + path
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: { record: { type: 'string' }, format: { type: 'string' } }
    })
    const [name, directory = '.', ...rest] = positionals
    if (!isName(name)) return null
    // The record folder is cleaned as a whole, so no directory goes with it.
    if (name === 'clean' && positionals.length > 1) return null
    if (rest.length || !directory) return null
    if ((name !== 'plan') !== Boolean(values.record)) return null
    const { format } = values
    if (format !== undefined && format !== 'human' && format !== 'json') return null
    if (format !== undefined && name !== 'plan' && name !== 'verify') return null
    return {
      name,
      root: absolute(directory),
      record: values.record && absolute(values.record),
      json: format === 'json'
    }
  } catch {
    return null
  }
}

async function apply(command: Command, planner: ChangePlanner, io: Terminal): Promise<ExitCode> {
  const { root, record } = command
  if (io.ci) {
    io.out(noCi)
    return 1
  }
  if (!io.interactive) {
    io.out('Refused: applying needs a person at an interactive terminal.')
    return 1
  }
  preflight(root, record!)
  const request = { root, eftVersion: io.version }
  const { plan } = await planner.plan(request)
  const { operations } = plan.content
  for (const line of describe(plan)) io.out(line)
  if (!operations.length) return 0
  io.out(
    [
      '',
      `Directory: ${printable(root)}`,
      'Before you agree:',
      '  - Writing is experimental. Check the result before you rely on it.',
      '  - Each existing file is rewritten in place. An edit another program saves at that instant is lost.',
      '  - A new file is made only where there is none. restore removes it while it holds what EFT wrote.',
      '  - If a write stops half way, run restore. The originals are in the record folder.'
    ].join('\n')
  )
  const groups = units(plan)
  const installing = groups.filter((group) => dependencyOf(group))
  const plain = groups.filter((group) => !dependencyOf(group))
  const codes: ExitCode[] = []
  const applied = new Set<Unit>()
  if (plain.length) codes.push(await edit(command, planner, io, plan, plain, installing.length === 0))
  for (const group of installing) {
    // Stops at the first that leaves something a person has to look at.
    if (codes.includes(3)) break
    // A unit that is the whole plan was just shown.
    let code: ExitCode
    try {
      code = await installUnit(command, planner, io, group, groups.length > 1)
    } catch (error) {
      // With nothing changed so far, it is the refusal it looks like.
      if (codes.every((c) => c === 1)) throw error
      const reason = error instanceof Error ? error.message : 'unknown'
      io.out(`Stopped: ${reasons[reason] ?? printable(reason)}. What is listed above as done stays.`)
      code = 3
    }
    if (code === 0) applied.add(group)
    codes.push(code)
  }
  const notApplied = installing.filter((group) => !applied.has(group))
  if (notApplied.length)
    io.out(
      [
        '',
        'Not applied, and so not met:',
        ...notApplied.map((group) => `  ${group[0]!.targets.map((t) => t.capabilityId).join(', ')}: needs ${dependencyOf(group)!.name}`)
      ].join('\n')
    )
  if (codes.includes(3)) return 3
  if (codes.includes(0) && plan.content.intents.some((i) => i.deferred))
    io.out('More changes are waiting. Run apply again to see them.')
  return codes.includes(0) ? 0 : 1
}

type Unit = ChangePlan['content']['operations']

/** The units that only write files: each is accepted, and then all are applied at once. */
async function edit(
  command: Command,
  planner: ChangePlanner,
  io: Terminal,
  plan: ChangePlan,
  groups: readonly Unit[],
  alone: boolean
): Promise<ExitCode> {
  let chosen = groups.flat()
  if (groups.length > 1 || !alone) {
    const accepted = []
    for (const [index, group] of groups.entries()) {
      io.out(['', `${index + 1} of ${groups.length}:`, ...group.flatMap((o) => shownChange(o.preview))].join('\n'))
      if ((await io.ask('Type "yes" to include it: ')) === 'yes') accepted.push(...group)
    }
    chosen = accepted
  }
  const phrase = `apply ${chosen.length}`
  if (!chosen.length || (await io.ask(`Type "${phrase}" to continue: `)) !== phrase) {
    io.out('Nothing was changed.')
    return 1
  }
  return write(command, planner, io, plan, chosen.map((o) => o.id))
}

async function write(
  command: Command,
  planner: ChangePlanner,
  io: Terminal,
  plan: ChangePlan,
  ids: readonly string[]
): Promise<ExitCode> {
  const { root, record } = command
  const desk = createConsentDesk()
  const consent = await desk.grant(plan, ids)
  const report = await applyPlan(
    { root, eftVersion: io.version, journal: record!, presented: plan, consent },
    { planner, desk }
  )
  const { lines, code } = outcome(report)
  for (const line of lines) io.out(line)
  // Success is only what was verified. What was done stands, so this never reads as "nothing changed".
  let verified = false
  try {
    verified = (await check(command, io, report.attempt)) === 0
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown'
    io.out('The change could not be verified: ' + (reasons[reason] ?? printable(reason)))
  }
  return code === 0 && !verified ? 3 : code
}

/**
 * One unit that needs a package: the package is installed first, and only then are the files that
 * load it written. Their changes are planned again and have to be exactly the ones shown.
 */
async function installUnit(
  command: Command,
  planner: ChangePlanner,
  io: Terminal,
  group: Unit,
  show: boolean
): Promise<ExitCode> {
  const { root, record } = command
  const dependency = dependencyOf(group)!
  if (show)
    io.out(['', `Needs ${dependency.name}:`, ...group.flatMap((o) => shownChange(o.preview))].join('\n'))
  // Found out now, so that a package is not installed for files that cannot be written.
  checkWritable(
    root,
    group.flatMap(({ effect }) =>
      effect.kind === 'add-dependency' ? [] : [{ path: effect.path, exists: effect.kind !== 'create-document' }]
    )
  )
  const installer = io.installer ?? sandboxed
  // The one tool of the system that EFT offers to install. A no leaves the rest of the run as it is.
  if (installer.unavailable() === 'bubblewrap-missing' && !('refusal' in inspectInstall(root)))
    await installBubblewrap(io.builder ?? system, io, 'to run npm isolated', 'apply')
  const answer = await install(root, record!, dependency, installer, io)
  if (answer.state === 'declined') {
    io.out('Nothing was installed.')
    return 1
  }
  if (answer.state !== 'installed') {
    const why = reasons[answer.reason!] ?? cannot[answer.reason!] ?? printable(answer.reason ?? '')
    if (answer.state === 'indeterminate') {
      io.out(`The installation did not finish: ${why}. Run restore to put the project back.`)
      return 3
    }
    io.out(`EFT does not install it here: ${why}.`)
    io.out(
      answer.reason === 'other-package-manager'
        ? `To do it yourself, add ${dependency.name}@${dependency.version} as a development dependency with your package manager, and apply again.`
        : `To do it yourself, run this and then apply again:\n    ${byHand(dependency)}`
    )
    return 1
  }
  io.out(`installed: ${dependency.name}@${dependency.version}`)
  const rest = group.filter((o) => o.effect.kind !== 'add-dependency').map((o) => o.id)
  // From here on something has changed, and nothing may say otherwise.
  const incomplete = (why: string): ExitCode => {
    io.out(`The package is installed and the files were not written: ${why}. Run apply again, or restore.`)
    return 3
  }
  try {
    const { plan } = await planner.plan({ root, eftVersion: io.version })
    if (!rest.every((id) => plan.content.operations.some((o) => o.id === id)))
      return incomplete('the project changed while installing')
    return (await write(command, planner, io, plan, rest)) === 0 ? 0 : 3
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unknown'
    return incomplete(reasons[reason] ?? printable(reason))
  }
}

export async function run(args: readonly string[], io: Terminal): Promise<ExitCode> {
  if (!args.length || args.includes('--help')) {
    io.out(usage(io.command ?? 'safe-apply'))
    return 0
  }
  const command = parse(args, io.cwd)
  if (!command) {
    // Someone asking for a format is reading stdout with a program.
    const say = args.some((a) => a === '--format' || a.startsWith('--format=')) ? io.error : io.out
    say(usage(io.command ?? 'safe-apply'))
    return 2
  }
  try {
    if (command.name === 'clean') return await clean(command, io)
    if (command.name === 'verify') return await check(command, io)
    if (command.name === 'restore') return await putBack(command, io)
    if (command.name === 'check') return await compile(command, io)
    const planner = createChangePlanner(io.domain())
    if (command.name === 'apply') return await apply(command, planner, io)
    const { plan } = await planner.plan({ root: command.root, eftVersion: io.version })
    if (command.json) io.out(planDocument(plan, io.version))
    else for (const line of describe(plan)) io.out(line)
    return 0
  } catch (error) {
    // Before the report nothing has been changed: the executor only throws while that holds.
    const code = error instanceof Error ? error.message : 'unknown'
    const refusal = 'Refused, nothing was changed: ' + (reasons[code] ?? printable(code))
    if (command.json) io.error(refusal)
    else io.out(refusal)
    return 1
  }
}

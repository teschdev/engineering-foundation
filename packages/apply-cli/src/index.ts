// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs'
import { isAbsolute, sep } from 'node:path'
import { parseArgs } from 'node:util'
import {
  applyPlan,
  disposableMarker,
  listRestorable,
  preflight,
  restore,
  type ApplyReport,
  type Restorable
} from '@eft/apply'
import { createChangePlanner, type ChangePlanner } from '@eft/assessment'
import { createConsentDesk, createRestoreDesk, type ChangePlan } from '@eft/core'

export interface Terminal {
  readonly cwd: string
  readonly version: string
  /** Both directions are a terminal, so a person can read the question and answer it. */
  readonly interactive: boolean
  domain(): object
  out(text: string): void
  ask(question: string): Promise<string>
}
/** 0 done, 1 refused with nothing changed, 2 wrong usage, 3 something incomplete or uncertain. */
export type ExitCode = 0 | 1 | 2 | 3

const usage = [
  'Engineering Foundation — safe apply (experimental, disposable copies only)',
  '  safe-apply plan  [directory]                    Show what would change. Writes nothing.',
  '  safe-apply apply [directory] --record <folder>  Ask, then apply to a disposable copy.',
  '  safe-apply restore [directory] --record <folder>  Ask, then put one file back.',
  `A disposable copy is a Linux ext4 directory holding a file named ${disposableMarker}.`,
  'The record folder is outside the copy and keeps the original files.'
].join('\n')

const reasons: Record<string, string> = {
  'not-a-disposable-copy': `This directory has no ${disposableMarker} file. Work on a copy and create it there.`,
  'unsupported-platform': 'Writing is only supported on Linux.',
  'unsupported-filesystem': 'Writing is only supported on ext4.',
  'mount-inside-project': 'A directory is mounted inside the project.',
  'unresolved-attempt': 'An earlier attempt on this project is unresolved. Run restore to settle it.',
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
  'journal-parent-missing': 'The folder that is to hold the record folder does not exist.',
  'invalid-root': 'The directory does not exist, or its path goes through a link.',
  'unrecognized-workspace': 'No supported project was found in this directory.'
}
// Paths come from the project being read, so nothing they hold may drive the terminal.
const printable = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, '?')

function describe(plan: ChangePlan): string[] {
  const { operations, intents } = plan.content
  const lines = operations.length
    ? [`${operations.length} change(s) proposed:`]
    : ['No change can be applied automatically.']
  for (const { preview } of operations)
    if ('addedLine' in preview)
      lines.push(
        `  ${printable(preview.path)}:${preview.line}`,
        `    + ${printable(preview.addedLine.trim())}`,
        `    Risk: ${preview.risk}`
      )
  const planned = new Set(operations.map((o) => o.id))
  const others = intents.filter((i) => i.operationId === null || !planned.has(i.operationId))
  const named = ({ target }: (typeof others)[number]): string =>
    `${target.capabilityId} (${printable(target.scope.kind === 'project' ? target.scope.projectId : 'workspace')})`
  const waiting = others.filter((i) => i.deferred)
  if (waiting.length) lines.push('Waiting for another run, one change per file at a time:')
  for (const intent of waiting) lines.push('  ' + named(intent))
  const left = others.filter((i) => !i.deferred)
  if (left.length) lines.push('Left for you:')
  for (const intent of left) lines.push(`  ${intent.classification}: ${named(intent)}`)
  return lines
}

function outcome(report: ApplyReport): { lines: string[]; code: ExitCode } {
  const lines = ['Result:']
  for (const { path, state, reason, original, locked } of report.operations) {
    lines.push(`  ${state}: ${printable(path)}${reason ? ` (${printable(reason)})` : ''}`)
    if (original) lines.push(`    Original kept at ${printable(original)}`)
    if (locked) lines.push(`    Still locked: ${printable(path)}.eft-lock`)
  }
  if (!report.recorded) lines.push('The record could not be completed.')
  const states = report.operations.map((o) => o.state)
  const clean = report.recorded && !report.operations.some((o) => o.locked)
  if (clean && states.every((s) => s === 'completed')) return { lines, code: 0 }
  const untouched = states.every((s) => s === 'failed' || s === 'not-started')
  return { lines, code: clean && untouched ? 1 : 3 }
}

const actions: Record<NonNullable<Restorable['found']>, string> = {
  applied: 'put the original back',
  missing: 'create the missing file again from the original',
  original: 'mark as settled, the file already holds the original',
  altered: 'mark as settled, the file was changed since and is not written',
  untouched: 'mark as settled, the file is not written'
}

async function putBack(command: Command, io: Terminal): Promise<ExitCode> {
  const { root, record } = command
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
  const result = await restore({ root, journal: record!, attempt, operationId }, consent, { desk })
  io.out(`${result.state}: ${printable(result.path)}${result.reason ? ` (${printable(result.reason)})` : ''}`)
  if (result.replaced) io.out(`  Replaced content kept at ${printable(result.replaced)}`)
  if (result.locked) io.out(`  Still locked: ${printable(result.path)}.eft-lock`)
  if (!result.recorded) io.out('The record could not be completed.')
  if (!result.recorded || result.locked || result.state === 'indeterminate') return 3
  return result.state === 'failed' ? 1 : 0
}

interface Command {
  readonly name: 'plan' | 'apply' | 'restore'
  readonly root: string
  readonly record: string | undefined
}
function parse(args: readonly string[], cwd: string): Command | null {
  const absolute = (path: string): string =>
    isAbsolute(path) ? path : path === '.' ? cwd : cwd + (cwd.endsWith(sep) ? '' : sep) + path
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      strict: true,
      allowPositionals: true,
      options: { record: { type: 'string' } }
    })
    const [name, directory = '.', ...rest] = positionals
    if ((name !== 'plan' && name !== 'apply' && name !== 'restore') || rest.length || !directory) return null
    if ((name !== 'plan') !== Boolean(values.record)) return null
    return { name, root: absolute(directory), record: values.record && absolute(values.record) }
  } catch {
    return null
  }
}

async function apply(command: Command, planner: ChangePlanner, io: Terminal): Promise<ExitCode> {
  const { root, record } = command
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
      'Before you agree:',
      '  - Each file is missing for a moment while it is replaced.',
      '  - The original stays beside the file until you remove it.',
      '  - Extended attributes and ACLs are lost, which can widen access to the file.'
    ].join('\n')
  )
  const phrase = `apply ${operations.length}`
  if ((await io.ask(`Type "${phrase}" to continue: `)) !== phrase) {
    io.out('Nothing was changed.')
    return 1
  }
  const desk = createConsentDesk()
  const consent = await desk.grant(
    plan,
    operations.map((o) => o.id)
  )
  const report = await applyPlan(
    { ...request, journal: record!, presented: plan, consent },
    { planner, desk }
  )
  const { lines, code } = outcome(report)
  for (const line of lines) io.out(line)
  if (code === 0 && plan.content.intents.some((i) => i.deferred))
    io.out('More changes are waiting. Run apply again to see them.')
  return code
}

export async function run(args: readonly string[], io: Terminal): Promise<ExitCode> {
  if (!args.length || args.includes('--help')) {
    io.out(usage)
    return 0
  }
  const command = parse(args, io.cwd)
  if (!command) {
    io.out(usage)
    return 2
  }
  try {
    if (command.name === 'restore') return await putBack(command, io)
    const planner = createChangePlanner(io.domain())
    if (command.name === 'apply') return await apply(command, planner, io)
    const { plan } = await planner.plan({ root: command.root, eftVersion: io.version })
    for (const line of describe(plan)) io.out(line)
    return 0
  } catch (error) {
    // Before the report nothing has been changed: the executor only throws while that holds.
    const code = error instanceof Error ? error.message : 'unknown'
    io.out('Refused, nothing was changed: ' + (reasons[code] ?? printable(code)))
    return 1
  }
}

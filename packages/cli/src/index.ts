// SPDX-License-Identifier: MPL-2.0
/// <reference types="node" />
import { parseArgs } from 'node:util'
import { isAbsolute, sep } from 'node:path'
import {
  execute,
  validateSelection,
  OperationError,
  UsageError,
  type Request,
  type Outcome
} from '@eft/application'

type Format = 'human' | 'json'
type Action = { text: string } | { request: Request; format: Format }
const help = {
  detect: 'Identify projects, technologies and version sources without assessment.',
  audit: 'Assess controls and evaluate Community. Filters limit presentation only.',
  plan: 'Describe Community gaps and recommendations. No changes are applied.'
}
function usage(command?: Request['command']): string {
  const commands = command ? [command] : Object.keys(help)
  return [
    'Engineering Foundation — passive inspection',
    ...commands.map((c): string => 'engineering-foundation ' + c + ' [options] [directory]'),
    ...(command ? [help[command]] : Object.values(help)),
    'Directory defaults to . (no parent search). Use -- before a path starting with a dash.',
    '--help   --format human|json (default human)   --no-color   --non-interactive',
    'No prompts or colors. Physical inspection requires Linux, procfs and a stable tree.',
    ...(!command ? ['--version   Show installed version.'] : []),
    ...(command !== 'detect' ? ['audit/plan: --policy community (default community)'] : []),
    ...(!command || command === 'audit'
      ? ['audit: --layer 1|2|3|4   --project <id>   --capability <id> (default all)']
      : []),
    'Example: engineering-foundation ' + (command ?? 'audit') + ' --format json .'
  ].join('\n')
}
function invalid(): never {
  throw new UsageError('invalid-arguments')
}
export function parse(args: string[], cwd: string, version: string): Action {
  if (args.length > 64 || Buffer.byteLength(args.join('\0')) > 16384) invalid()
  if (!args.length || (args.length === 1 && args[0] === '--help')) return { text: usage() }
  if (args.length === 1 && args[0] === '--version') return { text: version }
  const [command, ...rest] = args
  if (command !== 'audit' && command !== 'plan' && command !== 'detect') invalid()
  if (rest.length === 1 && rest[0] === '--help') return { text: usage(command) }
  const string = { type: 'string' } as const
  const boolean = { type: 'boolean' } as const
  const parseOptions = (): ReturnType<typeof parseArgs<typeof config>> => {
    try {
      return parseArgs(config)
    } catch {
      invalid()
    }
  }
  const config = {
    args: rest,
    strict: true,
    allowPositionals: true,
    tokens: true,
    options: {
      format: string,
      policy: string,
      layer: string,
      project: string,
      capability: string,
      'no-color': boolean,
      'non-interactive': boolean
    }
  } as const
  const parsed = parseOptions()
  const seen = new Set<string>()
  for (const token of parsed.tokens)
    if (token.kind === 'option') {
      if (seen.has(token.name) || token.value === '') invalid()
      seen.add(token.name)
    }
  const { layer, project, capability, policy, format = 'human' } = parsed.values
  const [dir = '.'] = parsed.positionals
  if (
    !dir ||
    dir.includes('\0') ||
    parsed.positionals.length > 1 ||
    (format !== 'human' && format !== 'json') ||
    (policy !== undefined && (command === 'detect' || policy !== 'community')) ||
    (layer !== undefined && !/^[1-4]$/.test(layer))
  )
    invalid()
  const filters = {
    ...(layer ? { layer: Number(layer) } : {}),
    ...(project ? { project } : {}),
    ...(capability ? { capability } : {})
  }
  validateSelection(command, filters)
  // Preserve every path component for the physical reader, including those before '..'.
  const root = isAbsolute(dir) ? dir : dir === '.' ? cwd : cwd + (cwd.endsWith(sep) ? '' : sep) + dir
  return { format, request: { command, root, filters } }
}
export interface Terminal {
  readonly cwd: string
  readonly version: string
  domain(): object
  render(outcome: Outcome, format: Format): string
  out(text: string): Promise<void>
  error(text: string): Promise<void>
}
export async function run(args: string[], io: Terminal): Promise<number> {
  let phase = 'invocation'
  try {
    const action = parse(args, io.cwd, io.version)
    phase = 'assessment'
    let text: string
    if ('text' in action) text = action.text
    else {
      const outcome = await execute(action.request, { schema: io.domain() })
      phase = 'report'
      text = io.render(outcome, action.format)
    }
    phase = 'output'
    await io.out(text + '\n')
    return 0
  } catch (error) {
    const code =
      error instanceof UsageError || error instanceof OperationError ? error.message : phase + '-failed'
    const hint =
      code === 'unsupported-platform'
        ? 'Linux with readable procfs is required.'
        : error instanceof UsageError
          ? 'Check --help.'
          : 'Cannot complete passive inspection.'
    try {
      await io.error('EFT_' + code.toUpperCase().replaceAll('-', '_') + ': ' + hint + '\n')
    } catch {
      return 1
    }
    return error instanceof UsageError ? 2 : 1
  }
}

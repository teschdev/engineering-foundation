// SPDX-License-Identifier: MPL-2.0
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { install, installCommand, runIsolated, sandboxProgram, type Limits, type Run } from '@eft/sandbox'
import { parse } from 'jsonc-parser'

/** The Angular CLI as the project installed it. Nothing else of the project is started. */
const ng = 'node_modules/@angular/cli/bin/ng.js'
/** The builders of Angular that take the option. Another one is left as the project wrote it. */
const takesFonts =
  /^@angular(?:\/build:application|-devkit\/build-angular:(?:application|browser|browser-esbuild))$/u
type Options = Record<string, unknown>
interface Target {
  readonly builder?: unknown
  readonly options?: Options
  readonly configurations?: Record<string, Options>
}

function withoutFonts(options: Options): void {
  const set = options['optimization']
  if (set === false) return
  const rest = typeof set === 'object' && set !== null ? set : { scripts: true, styles: true }
  options['optimization'] = { ...rest, fonts: false }
}

/**
 * The production build downloads fonts, and the sandbox has no network. For the copy that is built,
 * angular.json says not to, and nothing else of the build changes. Null leaves the file as it is.
 */
export function withoutFontDownload(content: string): string | null {
  const workspace = parse(content, [], { allowTrailingComma: true }) as {
    projects?: Record<string, { architect?: { build?: Target }; targets?: { build?: Target } }>
  } | null
  let changed = false
  for (const project of Object.values(workspace?.projects ?? {})) {
    const target = project?.architect?.build ?? project?.targets?.build
    if (!target || !takesFonts.test(String(target.builder))) continue
    // What a configuration does not set, it takes from the options.
    withoutFonts(((target as { options?: Options }).options ??= {}))
    for (const configuration of Object.values(target.configurations ?? {}))
      if ('optimization' in configuration) withoutFonts(configuration)
    changed = true
  }
  return changed ? JSON.stringify(workspace) : null
}

/** What the copy that is built holds instead of the project: `replace`, and angular.json without fonts. */
function offline(root: string, replace: NonNullable<Limits['replace']>): NonNullable<Limits['replace']> {
  const path = 'angular.json'
  const given = replace.find((file) => file.path === path)
  let content = given && new TextDecoder().decode(given.content)
  if (content === undefined) {
    // Only a plain file of a sensible size is read here, outside the sandbox.
    const found = lstatSync(join(root, path), { throwIfNoEntry: false })
    if (!found?.isFile() || found.size > 1024 * 1024) return replace
    content = readFileSync(join(root, path), 'utf8')
  }
  const changed = withoutFontDownload(content)
  if (changed === null) return replace
  return [...replace.filter((file) => file !== given), { path, content: new TextEncoder().encode(changed) }]
}

export interface Builder {
  hasBuild(root: string): boolean
  /** Why no build can be run on this machine, or null. */
  unavailable(): string | null
  installCommand(): string[] | null
  install(command: readonly string[]): boolean
  run(root: string, replace: NonNullable<Limits['replace']>): Promise<Run>
  /** Ends this process with the signal that interrupted a build. */
  raise(signal: NodeJS.Signals): void
}

export const system: Builder = {
  hasBuild: (root) => existsSync(join(root, 'angular.json')) && existsSync(join(root, ng)),
  unavailable: () => {
    const found = sandboxProgram()
    return 'reason' in found ? found.reason : null
  },
  installCommand: () => installCommand(),
  install,
  run: (root, replace) => runIsolated(root, [ng, 'build'], { replace: offline(root, replace) }),
  raise: (signal) => void process.kill(process.pid, signal)
}

/** One build, saying when a copy of the project was left on disk. */
export async function build(
  builder: Builder,
  io: { out(text: string): void },
  root: string,
  replace: NonNullable<Limits['replace']>
): Promise<Run> {
  io.out(replace.length ? 'Building without the changes of EFT...' : 'Building the project as it is...')
  const result = await builder.run(root, replace)
  if (result.leftover)
    io.out(`A copy of the project could not be deleted. Delete it yourself: ${result.leftover}`)
  if (result.signal) builder.raise(result.signal)
  return result
}

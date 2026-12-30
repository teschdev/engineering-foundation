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
type Fields = Record<string, unknown>
/** angular.json is written by the project: nothing about its shape is taken for granted. */
const fields = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null

/** The build target of each project of a workspace. */
function targets(workspace: unknown): Fields[] {
  return Object.values(fields(fields(workspace)?.['projects']) ?? {}).flatMap((project): Fields[] => {
    const declared = fields(project)?.['architect'] ?? fields(project)?.['targets']
    const build = fields(fields(declared)?.['build'])
    return build ? [build] : []
  })
}
const read = (content: string): unknown => parse(content, [], { allowTrailingComma: true })

/** `ng build` alone is production only when the project says so, so it is asked for by name. */
export function hasProduction(content: string): boolean {
  try {
    return targets(read(content)).some((t) => fields(fields(t['configurations'])?.['production']) !== null)
  } catch {
    return false
  }
}

function withoutFonts(options: Fields): void {
  const set = options['optimization']
  if (set === false) return
  options['optimization'] = { ...(fields(set) ?? { scripts: true, styles: true }), fonts: false }
}

/**
 * The production build downloads fonts, and the sandbox has no network. For the copy that is built,
 * angular.json says not to, and nothing else of the build changes. Null leaves the file as it is.
 */
export function withoutFontDownload(content: string): string | null {
  try {
    const workspace = read(content)
    let changed = false
    for (const target of targets(workspace)) {
      if (!takesFonts.test(String(target['builder']))) continue
      // What a configuration does not set, it takes from the options.
      const options = fields((target['options'] ??= {}))
      if (!options) continue
      withoutFonts(options)
      for (const configuration of Object.values(fields(target['configurations']) ?? {})) {
        const set = fields(configuration)
        if (set && 'optimization' in set) withoutFonts(set)
      }
      changed = true
    }
    return changed ? JSON.stringify(workspace) : null
  } catch {
    // Such as a file nested too deeply. The build reads it as it is.
    return null
  }
}

const workspaceFile = 'angular.json'
/** Only a plain file of a sensible size is read here, outside the sandbox. */
function workspaceText(root: string): string | null {
  const found = lstatSync(join(root, workspaceFile), { throwIfNoEntry: false })
  if (!found?.isFile() || found.size > 1024 * 1024) return null
  return readFileSync(join(root, workspaceFile), 'utf8')
}

/** What the copy that is built holds instead of the project: `replace`, and angular.json without fonts. */
function offline(root: string, replace: NonNullable<Limits['replace']>): NonNullable<Limits['replace']> {
  const given = replace.find((file) => file.path === workspaceFile)
  const content = given ? new TextDecoder().decode(given.content) : workspaceText(root)
  const changed = content === null ? null : withoutFontDownload(content)
  if (changed === null) return replace
  return [
    ...replace.filter((file) => file !== given),
    { path: workspaceFile, content: new TextEncoder().encode(changed) }
  ]
}

export interface Builder {
  hasBuild(root: string): boolean
  /** Whether the project has a production configuration, which is then the one built. */
  hasProduction(root: string): boolean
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
  hasProduction: (root) => hasProduction(workspaceText(root) ?? ''),
  unavailable: () => {
    const found = sandboxProgram()
    return 'reason' in found ? found.reason : null
  },
  installCommand: () => installCommand(),
  install,
  run: (root, replace) => {
    const configuration = system.hasProduction(root) ? ['--configuration=production'] : []
    return runIsolated(root, [ng, 'build', ...configuration], { replace: offline(root, replace) })
  },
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

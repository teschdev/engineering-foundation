// SPDX-License-Identifier: MPL-2.0
import { existsSync, lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  availableCap,
  type Cap,
  install,
  installCommand,
  runIsolated,
  sandboxProgram,
  type Limits,
  type Run
} from '@eft/sandbox'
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

/** The projects of a workspace, each with its build target when it has one. */
function projects(workspace: unknown): { name: string; build: Fields | null }[] {
  return Object.entries(fields(fields(workspace)?.['projects']) ?? {}).map(([name, value]) => {
    const project = fields(value)
    return { name, build: fields(fields(project?.['architect'] ?? project?.['targets'])?.['build']) }
  })
}
const read = (content: string): unknown => parse(content, [], { allowTrailingComma: true })

export interface Application {
  readonly name: string
  /** `ng build` alone is production only when the project says so, so it is asked for by name. */
  readonly production: boolean
}

export interface Workspace {
  /** Every project with a build target, libraries included: their source is compiled nowhere else. */
  readonly built: readonly Application[]
  /** Projects with no build target. */
  readonly without: readonly string[]
}

export function workspaceProjects(content: string): Workspace {
  try {
    const all = projects(read(content))
    return {
      built: all.flatMap(({ name, build }) =>
        build ? [{ name, production: fields(fields(build['configurations'])?.['production']) !== null }] : []
      ),
      without: all.filter(({ build }) => !build).map(({ name }) => name)
    }
  } catch {
    // Such as a file nested too deeply.
    return { built: [], without: [] }
  }
}

/** A name is given to the Angular CLI, so it must not read as an option. */
export const usableName = (name: string): boolean => /^(?:@[\w.-]+\/)?[A-Za-z0-9][\w.-]*$/u.test(name)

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
    for (const { build: target } of projects(workspace)) {
      if (!target || !takesFonts.test(String(target['builder']))) continue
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
  /** What there is to build, read from angular.json. */
  projects(root: string): Workspace
  /** Why no build can be run on this machine, or null. */
  unavailable(): string | null
  /** The limit on memory and processes this machine applies to a build, or null. */
  cap(): Promise<Cap | null>
  installCommand(): string[] | null
  install(command: readonly string[]): boolean
  run(
    root: string,
    replace: NonNullable<Limits['replace']>,
    application: Application,
    cap: Cap | null
  ): Promise<Run>
  /** Ends this process with the signal that interrupted a build. */
  raise(signal: NodeJS.Signals): void
}

export const system: Builder = {
  hasBuild: (root) => existsSync(join(root, 'angular.json')) && existsSync(join(root, ng)),
  projects: (root) => workspaceProjects(workspaceText(root) ?? ''),
  unavailable: () => {
    const found = sandboxProgram()
    return 'reason' in found ? found.reason : null
  },
  cap: () => availableCap(),
  installCommand: () => installCommand(),
  install,
  run: (root, replace, { name, production }, cap) => {
    // As a bare word, `help` is read as a request for help, which succeeds. As `--project=`, a name such as
    // `123` is read as a number, which matches no project.
    const args = [
      name === 'help' ? '--project=help' : name,
      ...(production ? ['--configuration=production'] : [])
    ]
    return runIsolated(root, [ng, 'build', ...args], { replace: offline(root, replace), cap })
  },
  raise: (signal) => void process.kill(process.pid, signal)
}

/** One build, saying when a copy of the project was left on disk. */
export async function build(
  builder: Builder,
  io: { out(text: string): void },
  root: string,
  replace: NonNullable<Limits['replace']>,
  application: Application,
  cap: Cap | null,
  /** Said before the line, to tell the applications of a workspace apart. */
  of: string
): Promise<Run> {
  io.out(
    of + (replace.length ? 'Building without the changes of EFT...' : 'Building the project as it is...')
  )
  const result = await builder.run(root, replace, application, cap)
  if (result.leftover)
    io.out(`A copy of the project could not be deleted. Delete it yourself: ${result.leftover}`)
  if (result.signal) builder.raise(result.signal)
  return result
}

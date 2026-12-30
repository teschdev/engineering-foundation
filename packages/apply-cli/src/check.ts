// SPDX-License-Identifier: MPL-2.0
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { install, installCommand, runIsolated, sandboxProgram, type Limits, type Run } from '@eft/sandbox'

/** The Angular CLI as the project installed it. Nothing else of the project is started. */
const ng = 'node_modules/@angular/cli/bin/ng.js'
/**
 * The development build checks types and templates as the production one does, and needs no
 * network, where production downloads fonts.
 */
const development = ['build', '--configuration=development']
const noDevelopment = /Configuration 'development' for target 'build' .*is not set in the workspace/u

export type Build =
  | Run
  | {
      readonly state: 'unavailable'
      readonly reason: 'no-development-configuration'
      readonly output: string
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
  run: (root, replace) => runIsolated(root, [ng, ...development], { replace }),
  raise: (signal) => void process.kill(process.pid, signal)
}

/** One build, saying when a copy of the project was left on disk. */
export async function build(
  builder: Builder,
  io: { out(text: string): void },
  root: string,
  replace: NonNullable<Limits['replace']>
): Promise<Build> {
  io.out(replace.length ? 'Building without the changes of EFT...' : 'Building the project as it is...')
  const result = await builder.run(root, replace)
  if (result.leftover)
    io.out(`A copy of the project could not be deleted. Delete it yourself: ${result.leftover}`)
  if (result.signal) builder.raise(result.signal)
  // Nothing was built, so it is not a build that failed.
  if (result.state === 'failed' && noDevelopment.test(result.output))
    return { state: 'unavailable', reason: 'no-development-configuration', output: result.output }
  return result
}

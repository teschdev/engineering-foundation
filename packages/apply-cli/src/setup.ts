// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { run, type ExitCode } from './index.js'

/** An answer typed or pasted before the question was shown is not an answer to it. */
async function discardPending(input: typeof process.stdin): Promise<void> {
  const drop = (): void => {}
  input.setRawMode(true)
  input.on('data', drop)
  await new Promise((done) => setTimeout(done, 100))
  input.off('data', drop)
  input.pause()
  input.setRawMode(false)
}

export interface Invocation {
  readonly version: string
  /** How the person calls the command. */
  readonly command: string
  /** What relative paths are read against. */
  readonly cwd: string
}

/** Any one of the variables of the usual CI systems is enough. `false` and `0` do not count. */
export function inCi(env: NodeJS.ProcessEnv): boolean {
  const set = (value: string | undefined): boolean => !!value && value !== 'false' && value !== '0'
  return [
    'CI',
    'CONTINUOUS_INTEGRATION',
    'GITHUB_ACTIONS',
    'GITLAB_CI',
    'BUILDKITE',
    'TF_BUILD',
    'JENKINS_URL',
    'TEAMCITY_VERSION',
    'CODEBUILD_BUILD_ID'
  ].some((name) => set(env[name]))
}

/** Runs the command against this process: its terminal and its streams. */
export async function main(args: readonly string[], invocation: Invocation): Promise<ExitCode> {
  // A reader that stops early, such as `head`, must not end the process in the middle of its work.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') process.exitCode = 3
  })
  const schema = new URL('../../../schemas/v1/domain.schema.json', import.meta.url)
  return run(args, {
    ...invocation,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ci: inCi(process.env),
    domain: (): object => JSON.parse(readFileSync(schema, 'utf8')) as object,
    out: (text): void => void process.stdout.write(text + '\n'),
    error: (text): void => void process.stderr.write(text + '\n'),
    async ask(question): Promise<string> {
      await discardPending(process.stdin)
      const line = createInterface({ input: process.stdin, output: process.stdout })
      try {
        return await line.question(question)
      } finally {
        line.close()
      }
    }
  })
}

#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'

// The installed command. Only `setup` loads code that can write, and only when it is asked for.
// A damaged runtime can fail before the command module starts.
try {
  if (process.argv[2] === 'setup') {
    const { main } = await import('@eft/apply-cli/setup')
    const manifest = readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
    const { version } = JSON.parse(manifest) as { version: string }
    // The real directory, as the passive commands read it. An inherited INIT_CWD is not where we are.
    const cwd = process.cwd()
    const command = 'engineering-foundation setup'
    process.exitCode = await main(process.argv.slice(3), { version, command, cwd })
  } else await import('@eft/cli/bin')
} catch {
  process.exitCode = 1
  process.stderr.once('error', (): void => {
    process.exitCode = 1
  })
  process.stderr.write('EFT_STARTUP_FAILED\n')
}
export {}

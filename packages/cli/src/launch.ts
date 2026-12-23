#!/usr/bin/env node
// SPDX-License-Identifier: MPL-2.0
// A damaged runtime can fail before the command module starts.
try {
  await import('./bin.js')
} catch {
  process.exitCode = 1
  process.stderr.once('error', (): void => { process.exitCode = 1 })
  process.stderr.write('EFT_STARTUP_FAILED\n')
}
export {}

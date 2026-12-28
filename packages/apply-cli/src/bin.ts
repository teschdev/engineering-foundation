// SPDX-License-Identifier: MPL-2.0
// The entry used from a checkout. The installed package goes through @eft/launch.
import { readFileSync } from 'node:fs'
import { main } from './setup.js'

const manifest = readFileSync(new URL('../../cli/package.json', import.meta.url), 'utf8')
const { version } = JSON.parse(manifest) as { version: string }
// pnpm runs scripts from the repository root and says where the person was.
const cwd = process.env['INIT_CWD'] ?? process.cwd()
process.exitCode = await main(process.argv.slice(2), { version, command: 'safe-apply', cwd })

// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { run } from './index.js'

const read = (path: string): { version?: string } =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version?: string }

process.exitCode = await run(process.argv.slice(2), {
  // pnpm runs scripts from the repository root and says where the person was.
  cwd: process.env['INIT_CWD'] ?? process.cwd(),
  version: read('../../cli/package.json').version!,
  interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  domain: (): object => read('../../../schemas/v1/domain.schema.json'),
  out: (text): void => void process.stdout.write(text + '\n'),
  async ask(question) {
    const line = createInterface({ input: process.stdin, output: process.stdout })
    try {
      return await line.question(question)
    } finally {
      line.close()
    }
  }
})

// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { run } from './index.js'

const read = (path: string): { version?: string } =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version?: string }

// A reader that stops early, such as `head`, must not end the process in the middle of its work.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') process.exitCode = 3
})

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

process.exitCode = await run(process.argv.slice(2), {
  // pnpm runs scripts from the repository root and says where the person was.
  cwd: process.env['INIT_CWD'] ?? process.cwd(),
  version: read('../../cli/package.json').version!,
  interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  domain: (): object => read('../../../schemas/v1/domain.schema.json'),
  out: (text): void => void process.stdout.write(text + '\n'),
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

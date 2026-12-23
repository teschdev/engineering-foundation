// SPDX-License-Identifier: MPL-2.0
import { readFileSync } from 'node:fs'
import { render, validator } from '@eft/reporting'
import { run } from './index.js'

function read(path: string): object {
  const data: unknown = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
  if (!data || typeof data !== 'object') throw Error('invalid-resource')
  return data
}
function write(stream: NodeJS.WritableStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once('error', reject)
    stream.write(text, (error) => (error ? reject(error) : resolve()))
  })
}
try {
  const manifest = read('../../../package.json')
  if (!('version' in manifest) || typeof manifest.version !== 'string') throw Error()
  const version = manifest.version
  let domain: object
  process.exitCode = await run(process.argv.slice(2), {
    cwd: process.cwd(),
    version,
    domain: (): object => (domain = read('../../../schemas/v1/domain.schema.json')),
    render: (result, format): string =>
      render(result, format, version, validator(domain, read('../../../schemas/v1/report.schema.json'))),
    out: (text): Promise<void> => write(process.stdout, text),
    error: (text): Promise<void> => write(process.stderr, text)
  })
} catch {
  process.exitCode = 1
  await write(process.stderr, 'EFT_STARTUP_FAILED\n').catch(() => undefined)
}

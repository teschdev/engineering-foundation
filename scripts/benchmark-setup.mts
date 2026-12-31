// SPDX-License-Identifier: MPL-2.0
// Linux ext4 diagnostic only, never a CI gate. Run with the directory of an unpacked package.
// Exits 1 when a command goes over its budget, see docs/testing/SETUP-BUDGETS.md.
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const budget = { seconds: 30, rssMiB: 768 }
const [, , directory] = process.argv
if (!directory) throw Error('Expected the directory of an unpacked package')
const installed = resolve(directory)
const scratch = mkdtempSync(join(tmpdir(), 'eft-bench-'))
const peak = join(scratch, 'peak')
const preload = join(scratch, 'peak.mjs')
writeFileSync(
  preload,
  `import { writeFileSync } from 'node:fs'
process.on('exit', () => writeFileSync(${JSON.stringify(peak)}, String(process.resourceUsage().maxRSS)))\n`
)
const { version } = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')) as { version: string }
// apply and restore ask a person, so here they are given a terminal that types what is asked for.
const answered = join(scratch, 'answered.mjs')
writeFileSync(
  answered,
  `import { readFileSync } from 'node:fs'
import { run } from ${JSON.stringify(pathToFileURL(join(installed, 'lib/apply-cli/src/index.js')).href)}
const schema = ${JSON.stringify(join(installed, 'schemas/v1/domain.schema.json'))}
process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(), version: ${JSON.stringify(version)}, interactive: true, ci: false,
  domain: () => JSON.parse(readFileSync(schema, 'utf8')),
  out: (text) => process.stdout.write(text + '\\n'),
  error: (text) => process.stderr.write(text + '\\n'),
  ask: async (question) => question.includes('restore') ? 'restore 1' : /"(.*)"/.exec(question)[1]
})\n`
)

const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
interface Shape {
  readonly id: string
  readonly projects: number
  readonly sources: number
  /** Size of each configuration that would be changed. */
  readonly config: number
  /** Documents of 1 MiB, to come near the total that is read. */
  readonly documents: number
}
const shapes: readonly Shape[] = [
  { id: 'S1 one project', projects: 1, sources: 50, config: 0, documents: 0 },
  { id: 'S2 sixteen projects', projects: 16, sources: 125, config: 0, documents: 0 },
  { id: 'S3 most projects and entries', projects: 128, sources: 74, config: 0, documents: 0 },
  { id: 'S4 most bytes changed and read', projects: 16, sources: 1, config: 262112, documents: 3 }
]

function fixture(shape: Shape, root: string): void {
  const put = (path: string, value: string): void => writeFileSync(join(root, path), value)
  mkdirSync(join(root, 'p'), { recursive: true })
  put('package.json', '{"name":"bench","workspaces":["p/*"]}')
  put('package-lock.json', '{"lockfileVersion":3,"packages":{"node_modules/typescript":{"version":"5.9.3"}}}')
  mkdirSync(join(root, '.git'))
  put('.git/HEAD', 'ref: refs/heads/main\n')
  for (let i = 0; i < shape.projects; i++) {
    const dir = 'p/p' + i
    mkdirSync(join(root, dir))
    put(dir + '/package.json', `{"name":"p${i}","devDependencies":{"typescript":"5.9.3"}}`)
    put(dir + '/tsconfig.json', config + ' '.repeat(Math.max(0, shape.config - config.length)))
    for (let j = 0; j < shape.sources; j++) put(`${dir}/s${j}.ts`, j ? "import './s0'\n" : '')
  }
  for (let i = 0; i < shape.documents; i++) put(`d${i}.md`, 'a'.repeat(1048576))
}

function measure(script: string, args: readonly string[]): { seconds: number; rssMiB: number; out: string } {
  const start = performance.now()
  const child = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, script, ...args], {
    cwd: scratch,
    env: { PATH: '/usr/bin:/bin', HOME: process.env['HOME'] },
    encoding: 'utf8',
    timeout: 600000,
    maxBuffer: 64 * 1024 ** 2
  })
  const seconds = (performance.now() - start) / 1000
  if (child.error) throw child.error
  assert.equal(child.status, 0, args.join(' ') + '\n' + child.stdout + child.stderr)
  return { seconds, rssMiB: Number(readFileSync(peak, 'utf8')) / 1024, out: child.stdout }
}

const middle = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!
let over = false
try {
  const bin = join(installed, 'lib/launch/src/index.js')
  for (const shape of shapes) {
    const seen = new Map<string, { seconds: number[]; rss: number[] }>()
    for (let run = 0; run < 5; run++) {
      const root = join(scratch, 'copy')
      const record = join(scratch, 'record')
      fixture(shape, root)
      const steps: [string, string, string[]][] = [
        ['plan', bin, ['setup', 'plan', root]],
        ['apply', answered, ['apply', root, '--record', record]],
        ['verify', bin, ['setup', 'verify', root, '--record', record]],
        ['restore', answered, ['restore', root, '--record', record]]
      ]
      for (const [name, script, args] of steps) {
        const result = measure(script, args)
        if (name === 'apply') assert.match(result.out, /completed: /)
        const kept = seen.get(name) ?? { seconds: [], rss: [] }
        kept.seconds.push(result.seconds)
        kept.rss.push(result.rssMiB)
        seen.set(name, kept)
      }
      rmSync(root, { recursive: true })
      rmSync(record, { recursive: true })
    }
    for (const [command, { seconds, rss }] of seen) {
      const elapsed = middle(seconds)
      const memory = Math.max(...rss)
      over ||= Math.max(...seconds) > budget.seconds || memory > budget.rssMiB
      console.log(
        `| ${shape.id} | ${command} | ${elapsed.toFixed(2)} | ${Math.max(...seconds).toFixed(2)} | ${memory.toFixed(0)} |`
      )
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
if (over) {
  console.error(`Over budget: ${budget.seconds} s or ${budget.rssMiB} MiB`)
  process.exitCode = 1
}

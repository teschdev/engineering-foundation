// SPDX-License-Identifier: MPL-2.0
// Linux diagnostic only. Run with an absolute installed EFT executable and a trusted checkout.
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
const [, , binary, checkout] = process.argv
if (!binary || !checkout) throw Error('Expected installed binary and checkout')
const scratch = mkdtempSync(join(tmpdir(), 'eft-bench-'))
const executable = resolve(binary)
function measure(id: string, args: string[], expected?: number): void {
  const metric = join(scratch, 'time')
  for (let run = 0; run <= 7; run++) {
    const child = spawnSync('/usr/bin/time', ['-f', '%e %U %S %M', '-o', metric, executable, ...args], {
      cwd: scratch,
      timeout: 120000,
      maxBuffer: 256 * 1024 ** 2
    })
    if (child.error) throw child.error
    if (!child.stdout.length) throw Error(id + ' empty stdout')
    if (child.status !== 0) throw Error(id + ':' + child.status + ':' + child.stderr?.toString())
    const stats = readFileSync(metric, 'utf8').trim().split(' ').map(Number)
    if (args.includes('--format=json')) {
      const data: { result: { workspace: { projects: unknown[] } } } = JSON.parse(child.stdout.toString())
      if (expected !== undefined && data.result.workspace.projects.length !== expected)
        throw Error('Unexpected project count in ' + id)
    }
    console.log(JSON.stringify({ id, run, stats, bytes: child.stdout.length }))
  }
}
function fixture(id: string, projects: number, sources: number): string {
  const root = join(scratch, id)
  mkdirSync(root)
  writeFileSync(join(root, 'package.json'), '{"workspaces":["*"]}')
  for (let i = 0; i < projects; i++) {
    const dir = join(root, 'p' + i)
    mkdirSync(dir)
    writeFileSync(
      join(dir, 'package.json'),
      '{"dependencies":{"@angular/core":"20.3.0","typescript":"5.9.3"}}'
    )
    writeFileSync(join(dir, 'tsconfig.json'), '{"compilerOptions":{"strict":true}}')
    for (let j = 0; j < sources; j++) {
      const imports = id === 'D06' ? 8 : j ? 1 : 0
      const src = Array.from(
        { length: imports },
        (_, k) => "import './s" + ((j + k + 1) % sources) + "'\n"
      ).join('')
      writeFileSync(join(dir, 's' + j + '.ts'), src)
    }
  }
  return root
}
try {
  measure('D01', ['--version'])
  const sizes: [string, number, number][] = [
    ['D02', 1, 50],
    ['D03', 4, 125],
    ['D04', 32, 245],
    ['D05', 128, 1],
    ['D06', 1, 1024],
    ['D07', 1, 1],
    ['D08', 1, 1],
    ['D09', 1, 1],
    ['D11', 1, 1]
  ]
  for (const [id, n, s] of sizes) {
    const root = fixture(id, n, s)
    if (id === 'D07')
      for (let i = 0; i < 16; i++)
        writeFileSync(
          join(root, 'p0', 'tsconfig' + (i || '') + '.json'),
          i === 15 ? '{}' : JSON.stringify({ extends: './tsconfig' + (i + 1) + '.json' })
        )
    if (id === 'D08') writeFileSync(join(root, 'p0/tsconfig.json'), '{"x":'.repeat(64) + '0' + '}'.repeat(64))
    if (id === 'D09')
      for (let i = 0; i < 8; i++) writeFileSync(join(root, 'z' + i + '.md'), 'a'.repeat(1048576))
    if (id === 'D11')
      for (let i = 0; i < 256; i++)
        writeFileSync(join(root, 'p0', 'a'.repeat(180) + i + '.md'), '[reference](missing.md)')
    measure(id, [id === 'D05' || id === 'D11' ? 'plan' : 'audit', '--format=json', root], n)
  }
  measure('D12', ['plan', '--format=json', resolve(checkout)])
} finally {
  rmSync(scratch, { recursive: true, force: true })
}

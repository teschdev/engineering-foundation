// SPDX-License-Identifier: MPL-2.0
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { afterEach } from 'vitest'
import { createAudit } from '../../packages/assessment/src/index.js'

const temporary: string[] = []
export function fixture(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'eft-m4-'))
  temporary.push(dir)
  for (const [name, value] of Object.entries(files)) {
    const file = join(dir, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  }
  return dir
}
afterEach(() => {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true })
})
export const audit = createAudit(
  JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')),
  () => new Date(0)
)

export async function evaluate(
  id: string,
  files: Record<string, unknown>,
  project?: string
): Promise<import('../../packages/core/src/index.js').Execution> {
  const report = await audit(fixture({ 'package.json': {}, ...files }))
  const entry = report.run?.results.find(
    (e) =>
      e.capabilityId === id &&
      (project
        ? e.scope.kind === 'project' && e.scope.projectId === 'project:' + project
        : e.scope.kind === 'workspace')
  )
  if (!entry) throw Error('No result for ' + id + JSON.stringify(report.run?.diagnostics))
  return entry
}

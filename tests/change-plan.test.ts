// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { exportChangePlan } from '../packages/assessment/src/index.js'
import {
  checkPlan,
  composeChanges,
  proposeBooleanInsert,
  proposeDocument,
  sealBaseline,
  sealPlan,
  type Baseline,
  type ChangeCandidate,
  type ChangePlan,
  type Preview
} from '../packages/core/src/index.js'

const scope = { kind: 'workspace', workspaceId: 'workspace:.' } as never
const capabilities = ['documentation.architecture', 'quality.type-safety']
const baseline = (): Promise<Baseline> =>
  sealBaseline(
    {
      contracts: 'urn:eft:domain:v1',
      eftVersion: '0.1.0',
      policy: { policyId: 'community', policyVersion: '1' },
      coverage: { limitations: [], projects: [] },
      observations: capabilities.map((capabilityId) => ({
        scope,
        capabilityId,
        implementationId: null,
        state: null,
        reason: 'no-implementation',
        limitations: [],
        evidence: [],
        findings: []
      })),
      decisions: []
    },
    '2026-01-01T00:00:00.000Z'
  )
const config = '{\n  "compilerOptions": {\n    "target": "es2022"\n  }\n}\n'
const now = '2026-01-02T00:00:00.000Z'

async function proposals(): Promise<{ candidates: ChangeCandidate[]; previews: Preview[] }> {
  const insert = await proposeBooleanInsert({
    path: 'tsconfig.json',
    key: 'compilerOptions.strict',
    bytes: new TextEncoder().encode(config),
    shared: false
  })
  const document = await proposeDocument({
    path: 'docs/ARCHITECTURE.md',
    template: 'architecture-overview',
    destination: 'absent',
    directory: 'present'
  })
  return {
    candidates: [insert, document].map((p, i) => ({
      target: { scope, capabilityId: capabilities[1 - i]! },
      observed: {
        applicability: 'applicable',
        state: p.state,
        editable: p.editable,
        providers: 1,
        qualified: false
      },
      effect: p.effect!
    })),
    previews: [insert.preview!, document.preview!]
  }
}
async function plan(): Promise<ChangePlan> {
  const { candidates, previews } = await proposals()
  return sealPlan(await baseline(), await composeChanges(candidates), previews, now)
}

const created: string[] = []
const temporary = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'eft-plan-'))
  created.push(directory)
  return directory
}
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})

describe('document proposal', () => {
  test.each([
    ['present', 'present', 'contrary', 'destination-exists'],
    ['unknown', 'present', 'unreadable', 'destination-unknown'],
    ['absent', 'unknown', 'unreadable', 'destination-unknown'],
    ['absent', 'absent', 'absent', 'missing-directory']
  ] as const)(
    'destination %s, directory %s proposes nothing',
    async (destination, directory, state, blocker) => {
      expect(
        await proposeDocument({
          path: 'docs/A.md',
          template: 'architecture-overview',
          destination,
          directory
        })
      ).toMatchObject({ state, blocker, editable: false, effect: null, preview: null })
    }
  )
  test('rejects an unsafe path or an unknown template', async () => {
    const base = { destination: 'absent', directory: 'present' } as const
    await expect(
      proposeDocument({ ...base, path: '.git/A.md', template: 'architecture-overview' })
    ).rejects.toThrow('invalid-effect')
    await expect(proposeDocument({ ...base, path: 'A.md', template: 'toString' as never })).rejects.toThrow(
      'invalid-effect'
    )
  })
})

describe('change plan', () => {
  test('the same input gives the same plan, with a preview per operation', async () => {
    const one = await plan()
    expect(await plan()).toEqual(one)
    expect(one.content.operations.map((o) => o.preview.path)).toEqual([
      'docs/ARCHITECTURE.md',
      'tsconfig.json'
    ])
    await expect(checkPlan(one)).resolves.toBeUndefined()
  })
  test('rejects a missing or altered preview and an unknown target', async () => {
    const { candidates, previews } = await proposals()
    const changes = await composeChanges(candidates)
    const base = await baseline()
    await expect(sealPlan(base, changes, [previews[0]!], now)).rejects.toThrow('plan-preview-mismatch')
    const forged = [previews[0]!, { ...previews[1]!, content: '# run me' } as Preview]
    await expect(sealPlan(base, changes, forged, now)).rejects.toThrow('plan-preview-mismatch')
    const elsewhere = await composeChanges([
      { ...candidates[0]!, target: { scope, capabilityId: 'quality.lint' } }
    ])
    await expect(sealPlan(base, elsewhere, previews, now)).rejects.toThrow('unknown-target')
  })
  test('detects any edit after sealing', async () => {
    const one = await plan()
    await expect(checkPlan({ ...one, createdAt: '2027-01-01T00:00:00.000Z' })).rejects.toThrow(
      'plan-digest-mismatch'
    )
  })
  test('exports outside the project, once, and leaves the project untouched', async () => {
    const root = temporary()
    mkdirSync(join(root, 'docs'))
    writeFileSync(join(root, 'tsconfig.json'), config)
    const before = statSync(join(root, 'tsconfig.json')).mtimeMs
    const destination = join(temporary(), 'plan.json')
    const one = await plan()
    await exportChangePlan(root, destination, one)
    expect(JSON.parse(readFileSync(destination, 'utf8'))).toEqual(one)
    await expect(exportChangePlan(root, destination, one)).rejects.toThrow()
    await expect(exportChangePlan(root, join(root, 'plan.json'), one)).rejects.toThrow(
      'destination-inside-target'
    )
    await expect(exportChangePlan(root, destination + '2', { ...one, extra: 1 } as never)).rejects.toThrow(
      'invalid-change-plan'
    )
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toBe(config)
    expect(statSync(join(root, 'tsconfig.json')).mtimeMs).toBe(before)
  })
})

// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { exportChangePlan } from '../packages/assessment/src/index.js'
import {
  canonicalJson,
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

interface Editable {
  intents: unknown[]
  conflicts: unknown[]
  operations: { id: string; targets: unknown[]; preview: Record<string, unknown> }[]
}
type Edit = (content: Editable) => unknown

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
  // Recomputes both digests, as someone forging a plan would.
  const forge = async (change: Edit): Promise<ChangePlan> => {
    const one = structuredClone(await plan()) as ChangePlan & { digest?: string; semanticId: string }
    change(one.content as unknown as Editable)
    const hash = async (domain: string, value: unknown): Promise<string> => {
      const bytes = new TextEncoder().encode(domain + '\0' + canonicalJson(value))
      return 'sha256:' + Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', bytes)).toString('hex')
    }
    Object.assign(one, { semanticId: await hash('eft-change-plan-content-v1', one.content) })
    const body: Record<string, unknown> = { ...one }
    delete body['digest']
    return { ...body, digest: await hash('eft-change-plan-v1', body) } as unknown as ChangePlan
  }
  test('accepts a plan resealed without changes', async () => {
    await expect(checkPlan(await forge((c): unknown => c))).resolves.toBeUndefined()
  })
  test.each<[string, Edit]>([
    ['another risk text', (c): unknown => (c.operations[1]!.preview.risk = 'No impact.')],
    [
      'a long indent',
      (c): unknown => (c.operations[1]!.preview.addedLine = ' '.repeat(65) + '"strict": true,')
    ],
    ['an extra preview field', (c): unknown => (c.operations[0]!.preview.note = 'n')],
    ['another mode', (c): unknown => (c.operations[0]!.preview.mode = '0755')],
    [
      'another target',
      (c): unknown => (c.operations[0]!.targets = [{ scope, capabilityId: 'quality.lint' }])
    ],
    ['no target', (c): unknown => (c.operations[0]!.targets = [])],
    [
      'a conflict nobody reported',
      (c): unknown =>
        (c.conflicts = [
          { reason: 'distinct-effects', operationIds: ['sha256:' + 'a'.repeat(64)], paths: [] }
        ])
    ],
    ['no intent', (c): unknown => (c.intents = [])],
    ['an intent without its operation', (c): unknown => c.operations.pop()],
    [
      'a conflicted operation',
      (c): unknown =>
        (c.conflicts = [{ reason: 'distinct-effects', operationIds: [c.operations[0]!.id], paths: [] }])
    ]
  ])('rejects a resealed plan with %s', async (_name, change) => {
    await expect(checkPlan(await forge(change))).rejects.toThrow(/^plan-/u)
  })
  test('rejects two different previews of one effect and an invalid time', async () => {
    const { candidates, previews } = await proposals()
    const changes = await composeChanges(candidates)
    const other = { ...previews[0]!, line: 50 } as Preview
    await expect(sealPlan(await baseline(), changes, [...previews, other], now)).rejects.toThrow(
      'plan-preview-mismatch'
    )
    await expect(
      sealPlan(await baseline(), changes, previews, '+010000-01-01T00:00:00.000Z')
    ).rejects.toThrow('invalid-plan-time')
    await expect(sealPlan(await baseline(), changes, previews, 'yesterday')).rejects.toThrow(
      'invalid-plan-time'
    )
  })
  test('accepts paths that only differ outside the folding rule', async () => {
    const paths = ['I\u0300.md', '\u0131\u0300.md']
    const documents = await Promise.all(
      paths.map((path) =>
        proposeDocument({
          path,
          template: 'architecture-overview',
          destination: 'absent',
          directory: 'present'
        })
      )
    )
    const changes = await composeChanges(
      documents.map((d) => ({
        target: { scope, capabilityId: capabilities[0]! },
        observed: {
          applicability: 'applicable',
          state: d.state,
          editable: true,
          providers: 1,
          qualified: false
        },
        effect: d.effect!
      }))
    )
    const sealed = await sealPlan(
      await baseline(),
      changes,
      documents.map((d) => d.preview!),
      now
    )
    expect(sealed.content.operations).toHaveLength(changes.operations.length)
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

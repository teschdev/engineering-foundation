// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { compareBaselines, createBaselines, type Baseline, type Baselines } from '../packages/assessment/src/index.js'
import { canonicalJson, sealBaseline, type BaselineContent } from '../packages/core/src/index.js'

const schema = JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8'))
const at = (time: string): Baselines => createBaselines(schema, () => new Date(time))
const tools = at('2026-01-01T00:00:00.000Z')

function project(strict: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'eft-baseline-'))
  mkdirSync(join(root, 'src'))
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'sample', devDependencies: { typescript: '5.9.3' } })
  )
  writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict } }))
  writeFileSync(join(root, 'src/index.ts'), 'export const value = 1\n')
  return root
}
const outside = (): string => mkdtempSync(join(tmpdir(), 'eft-export-'))
const capture = (root: string): Promise<Baseline> => tools.capture({ root, eftVersion: '0.1.0' })
const reseal = (b: Baseline, change: Partial<BaselineContent>): Promise<Baseline> =>
  sealBaseline({ ...b.content, ...change }, b.capturedAt)

describe('identity', () => {
  test('reordered evidence and another capture time keep the semantic identity', async () => {
    const root = project(true)
    const first = await capture(root)
    const later = await at('2026-02-02T00:00:00.000Z').capture({ root, eftVersion: '0.1.0' })
    expect(later.semanticId).toBe(first.semanticId)
    expect(later.digest).not.toBe(first.digest)
    const reversed = await reseal(first, {
      observations: [...first.content.observations]
        .reverse()
        .map((o) => ({ ...o, evidence: [...o.evidence].reverse() })),
      decisions: [...first.content.decisions].reverse()
    })
    expect(reversed.semanticId).toBe(first.semanticId)
  })
  test('canonical encoding vector for other readers', async () => {
    const sealed = await sealBaseline(
      {
        contracts: 'urn:eft:domain:v1',
        eftVersion: '0.1.0',
        policy: { policyId: 'eft.community', policyVersion: '0.1.0' },
        coverage: { limitations: [], projects: [] },
        observations: [],
        decisions: []
      },
      '2026-01-01T00:00:00.000Z'
    )
    expect(sealed.semanticId).toMatchInlineSnapshot(`"sha256:20d8bb79a65cce75f9260314ffb4917e30cec5de6815263b624dd0c663637969"`)
    expect(sealed.digest).toMatchInlineSnapshot(`"sha256:71ac7518952e71cecfd432fcb0025ef111fcb9516d0669fec0f2a98220462ed6"`)
  })
})

describe('comparison', () => {
  test('equal copies and a changed compiler option', async () => {
    const before = await capture(project(false))
    const copy = await capture(project(false))
    expect(compareBaselines(before, copy).observations.every((x) => x.change === 'equal')).toBe(true)
    const result = compareBaselines(before, await capture(project(true)))
    expect(result.incompatibility).toBeNull()
    expect(result.decisions.filter((x) => x.change === 'changed').map((x) => x.capabilityId)).toContain(
      'quality.type-safety'
    )
  })
  test('partial coverage never implies removal or addition', async () => {
    const full = await capture(project(true))
    const partial = await reseal(full, {
      coverage: { limitations: ['entry-limit'], projects: [] },
      observations: [],
      decisions: []
    })
    expect(new Set(compareBaselines(full, partial).observations.map((x) => x.change))).toEqual(
      new Set(['incomparable'])
    )
    expect(new Set(compareBaselines(partial, full).decisions.map((x) => x.change))).toEqual(
      new Set(['incomparable'])
    )
    const smaller = await reseal(full, { decisions: full.content.decisions.slice(1) })
    expect(compareBaselines(full, smaller).decisions.filter((x) => x.change === 'removed')).toHaveLength(1)
    expect(compareBaselines(smaller, full).decisions.filter((x) => x.change === 'added')).toHaveLength(1)
  })
  test.each([
    ['policy', { policy: { policyId: 'eft.community', policyVersion: '9.0.0' } }],
    ['eft-version', { eftVersion: '9.0.0' }]
  ])('different %s is incomparable', async (reason, change) => {
    const before = await capture(project(true))
    const result = compareBaselines(before, await reseal(before, change))
    expect(result.incompatibility).toBe(reason)
    expect(result.decisions.every((x) => x.change === 'incomparable')).toBe(true)
  })
})

describe('stability', () => {
  test('moved lines and whitespace around a duplicate key do not change the identity', async () => {
    const root = project(true)
    writeFileSync(join(root, 'src/b.ts'), 'export const b = 1\n')
    writeFileSync(join(root, 'src/index.ts'), "import './b.js'\n")
    writeFileSync(join(root, 'tsconfig.base.json'), '{"a":1,"a":2}')
    const before = await capture(root)
    writeFileSync(join(root, 'src/index.ts'), "// header\nimport './b.js'\n")
    writeFileSync(join(root, 'tsconfig.base.json'), '{ "a":1, "a":2}')
    expect((await capture(root)).semanticId).toBe(before.semanticId)
  })
  test('gaining an implementation is a change, not a removal and an addition', async () => {
    const before = await capture(project(true))
    const unselected = await reseal(before, {
      observations: before.content.observations.map((o) =>
        o.capabilityId === 'quality.type-safety'
          ? { ...o, implementationId: null, state: null, reason: 'not-applicable', evidence: [] }
          : o
      )
    })
    const changes = compareBaselines(unselected, before).observations
    expect(changes.filter((x) => x.change === 'added' || x.change === 'removed')).toEqual([])
    expect(changes.filter((x) => x.change === 'changed').length).toBeGreaterThan(0)
  })
  test('integer-like keys keep the documented order', () => {
    expect(canonicalJson({ '10': 1, '2': 1, '-a': 1 })).toBe('{"-a":1,"10":1,"2":1}')
  })
  test('a destination with .. after a link follows the operating system', async () => {
    const root = project(true)
    const link = join(outside(), 'link')
    mkdirSync(join(root, 'src/deep'))
    symlinkSync(join(root, 'src/deep'), link)
    await expect(tools.export(root, link + '/../b.json', await capture(root))).rejects.toThrow('inside-target')
  })
})

describe('review findings', () => {
  test.each([
    ['compliance', /"compliance":"[a-z-]+"/u, '"compliance":"banana"'],
    ['requirement', /"requirement":"[a-z-]+"/u, '"requirement":"nope"'],
    ['status', /"status":"[a-z-]+"/u, '"status":"banana"'],
    ['assurance', /"assurance":"[a-z-]+"/u, '"assurance":"certified"'],
    ['time', /"capturedAt":"[^"]+"/u, '"capturedAt":"yesterday"']
  ])('an unknown %s is rejected even with matching digests', async (_name, pattern, value) => {
    const { content, capturedAt } = await capture(project(true))
    const forged = JSON.parse(JSON.stringify({ content, capturedAt }).replace(pattern, value))
    const file = join(outside(), 'forged.json')
    writeFileSync(file, JSON.stringify(await sealBaseline(forged.content, forged.capturedAt)))
    await expect(tools.load(file)).rejects.toThrow('invalid-baseline')
  })
  test('a root written with .. after a link is still recognized', async () => {
    const root = project(true)
    const link = join(outside(), 'link')
    symlinkSync(join(root, 'src'), link)
    await expect(tools.export(link + '/..', join(root, 'b.json'), await capture(root))).rejects.toThrow(
      'inside-target'
    )
  })
  test('truncated evidence is never reported as equal, nor its decision as changed', async () => {
    const before = await capture(project(true))
    const cut = await reseal(before, {
      observations: before.content.observations.map((o) =>
        o.capabilityId === 'quality.type-safety' ? { ...o, limitations: ['evidence-limit'] } : o
      )
    })
    const result = compareBaselines(cut, cut)
    for (const list of [result.observations, result.decisions])
      expect(
        new Set(list.filter((x) => x.capabilityId === 'quality.type-safety').map((x) => x.change))
      ).toEqual(new Set(['incomparable']))
  })
  test('a moved skipped test keeps the identity', async () => {
    const root = project(true)
    writeFileSync(join(root, 'src/a.spec.ts'), "it.skip('x', () => {})\n")
    const before = await capture(root)
    writeFileSync(join(root, 'src/a.spec.ts'), "// header\nit.skip('x', () => {})\n")
    expect((await capture(root)).semanticId).toBe(before.semanticId)
  })
  test('identical captures of a monorepo compare as equal', async () => {
    const root = project(true)
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }))
    mkdirSync(join(root, 'packages/a'), { recursive: true })
    writeFileSync(
      join(root, 'packages/a/package.json'),
      JSON.stringify({ name: 'a', devDependencies: { typescript: '5.9.3' } })
    )
    const result = compareBaselines(await capture(root), await capture(root))
    expect([...result.observations, ...result.decisions].filter((x) => x.change !== 'equal')).toEqual([])
  })
  test('keeps references to the run, finding evidence and the revision source', async () => {
    const root = project(true)
    writeFileSync(join(root, 'src/a.spec.ts'), "it.skip('x', () => {})\n")
    const revision = { id: 'abc123', source: 'operator' }
    const baseline = await tools.capture({ root, eftVersion: '0.1.0', revision })
    expect(baseline.revision).toEqual(revision)
    expect(baseline.references.some((r) => r.evidenceIds.length)).toBe(true)
    const findings = baseline.content.observations.flatMap((o) => o.findings)
    expect(findings.some((f) => f.evidence.length)).toBe(true)
  })
  test('a file that is not UTF-8 is an invalid artifact', async () => {
    const file = join(outside(), 'binary')
    writeFileSync(file, Buffer.from([0xff, 0xfe, 0x00]))
    await expect(tools.load(file)).rejects.toThrow('invalid-artifact')
  })
  test('encoding vector with content', async () => {
    const scope = { kind: 'workspace', workspaceId: 'workspace:.' } as never
    const sealed = await sealBaseline(
      {
        contracts: 'urn:eft:domain:v1',
        eftVersion: '0.1.0',
        policy: { policyId: 'eft.community', policyVersion: '0.1.0' },
        coverage: { limitations: [], projects: [{ id: 'project:.', path: '.' }] },
        observations: [
          {
            scope,
            capabilityId: 'verification.ci',
            implementationId: null,
            state: null,
            reason: 'not-applicable',
            limitations: ['b', 'a'],
            evidence: [],
            findings: []
          }
        ],
        decisions: []
      },
      '2026-01-01T00:00:00.000Z'
    )
    expect([sealed.semanticId, sealed.digest]).toMatchInlineSnapshot(`
      [
        "sha256:18d285e07d6f6f5d83ee28aa7ebce9a81187543fabf5b2cdcd125782335fec0d",
        "sha256:be7035a280cabf2adbfabdaa4966ed8e3854c89f6e30e326b1564e6810dc1ae4",
      ]
    `)
  })
})

describe('export and load', () => {
  test('writes an owner-only file outside the target, once', async () => {
    const root = project(true)
    const baseline = await capture(root)
    const file = join(outside(), 'baseline.json')
    await tools.export(root, file, baseline)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(await tools.load(file)).toEqual(baseline)
    await expect(tools.export(root, file, baseline)).rejects.toThrow('EEXIST')
  })
  test('rejects destinations inside the target, also through a link', async () => {
    const root = project(true)
    const baseline = await capture(root)
    await expect(tools.export(root, join(root, 'b.json'), baseline)).rejects.toThrow('inside-target')
    await expect(tools.export(root, join(root, 'src/b.json'), baseline)).rejects.toThrow('inside-target')
    const link = join(outside(), 'alias')
    symlinkSync(root, link)
    await expect(tools.export(root, join(link, 'b.json'), baseline)).rejects.toThrow('inside-target')
  })
  test('rejects corrupt, unknown, duplicate-key, extra-field, oversized and linked input', async () => {
    const baseline = await capture(project(true))
    const dir = outside()
    const valid = JSON.stringify(baseline)
    const cases: Record<string, string> = {
      corrupt: valid.slice(0, -20),
      tampered: valid.replace('"eftVersion":"0.1.0"', '"eftVersion":"0.1.1"'),
      version: valid.replace('"version":"1.0.0"', '"version":"2.0.0"'),
      duplicate: valid.replace('{', '{"version":"1.0.0",'),
      extra: valid.replace('{', '{"note":"x",'),
      oversized: valid + ' '.repeat(8388608)
    }
    for (const [name, content] of Object.entries(cases)) {
      writeFileSync(join(dir, name), content)
      await expect(tools.load(join(dir, name)), name).rejects.toThrow(
        /invalid-artifact|invalid-baseline|digest-mismatch|artifact-too-large/u
      )
    }
    writeFileSync(join(dir, 'good'), valid)
    symlinkSync(join(dir, 'good'), join(dir, 'linked'))
    await expect(tools.load(join(dir, 'linked'))).rejects.toThrow()
  })
})

// SPDX-License-Identifier: MPL-2.0
import { describe, expect, test } from 'vitest'
import {
  classify,
  composeChanges,
  operationId,
  type ChangeCandidate,
  type ChangeTarget,
  type Effect,
  type Observed
} from '../packages/core/src/index.js'

const ready: Observed = {
  applicability: 'applicable',
  state: 'absent',
  providers: 1,
  editable: true,
  qualified: false
}
const target = (name: string): ChangeTarget => ({
  scope: {
    kind: 'project',
    workspaceId: 'workspace:.',
    projectId: 'project:' + name
  } as never,
  capabilityId: 'quality.type-safety'
})
const sha = (c: string): string => 'sha256:' + c.repeat(64)
const strict = (path: string, before = 'a'): Effect => ({
  kind: 'insert-boolean',
  path,
  key: 'compilerOptions.strict',
  value: true,
  beforeDigest: sha(before),
  afterDigest: sha('d')
})
const guide = (path: string): Effect => ({
  kind: 'create-document',
  path,
  contentDigest: sha('b')
})
const candidate = (name: string, effect: Effect, requires: Effect[] = []): ChangeCandidate => ({
  target: target(name),
  observed: ready,
  effect,
  requires
})

describe('classification', () => {
  test.each<[string, Partial<Observed>, string | null]>([
    ['unknown applicability', { applicability: 'unknown' }, 'investigation-required'],
    ['unreadable input', { state: 'unreadable' }, 'investigation-required'],
    ['already satisfied', { state: 'satisfied' }, null],
    ['not applicable', { applicability: 'not-applicable' }, null],
    ['explicit contrary value', { state: 'contrary' }, 'conflicting'],
    ['no provider', { providers: 0 }, 'unsupported'],
    ['two providers', { providers: 2 }, 'assisted'],
    ['shared or unsupported format', { editable: false }, 'manual'],
    ['not editable with two providers', { providers: 2, editable: false }, 'manual'],
    ['not yet qualified for writing', {}, 'assisted'],
    ['qualified', { qualified: true }, 'automatic-after-consent']
  ])('%s', (_name, change, expected) => {
    expect(classify({ ...ready, ...change })).toBe(expected)
  })
})

describe('operations', () => {
  test('the same input in any order gives the same plan', async () => {
    const input = [candidate('b', strict('b/tsconfig.json')), candidate('a', guide('ARCHITECTURE.md'))]
    const plan = await composeChanges(input)
    expect(await composeChanges([...input].reverse())).toEqual(plan)
    expect(plan.operations.map((o) => o.effect.path)).toEqual(['ARCHITECTURE.md', 'b/tsconfig.json'])
  })
  test('nothing is proposed for a satisfied, contrary or uneditable state', async () => {
    const plan = await composeChanges(
      (['satisfied', 'contrary', 'unknown'] as const).map((state) => ({
        target: target(state),
        observed: { ...ready, state },
        effect: strict(state + '/tsconfig.json')
      }))
    )
    expect(plan.operations).toEqual([])
    expect(plan.intents.map((i) => i.classification).sort()).toEqual([
      'conflicting',
      'investigation-required'
    ])
  })
  test('identical effects collapse and keep every referring scope', async () => {
    const effect = strict('tsconfig.base.json')
    const plan = await composeChanges([candidate('a', effect), candidate('b', effect)])
    expect(plan.operations).toHaveLength(1)
    expect(plan.operations[0]?.targets).toHaveLength(2)
  })
  test('distinct effects on one file are all rejected, ignoring letter case', async () => {
    const plan = await composeChanges([
      candidate('a', strict('tsconfig.json', 'a')),
      candidate('b', strict('TSCONFIG.json', 'c'))
    ])
    expect(plan.operations).toEqual([])
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['distinct-effects'])
    expect(new Set(plan.intents.map((i) => i.classification))).toEqual(new Set(['conflicting']))
  })
  test('compatible inserts in one file are planned one at a time, not treated as a conflict', async () => {
    const templates: Effect = {
      ...(strict('tsconfig.json') as Extract<Effect, { kind: 'insert-boolean' }>),
      key: 'angularCompilerOptions.strictTemplates'
    }
    const plan = await composeChanges([candidate('a', strict('tsconfig.json')), candidate('b', templates)])
    expect(plan.conflicts).toEqual([])
    expect(plan.operations).toHaveLength(1)
    expect(plan.intents.map((i) => i.deferred).sort()).toEqual([false, true])
    expect(plan.intents.map((i) => i.classification)).toEqual(['assisted', 'assisted'])
  })
  test('conflicting intents keep the ID named by the conflict', async () => {
    const plan = await composeChanges([
      candidate('a', strict('tsconfig.json', 'a')),
      candidate('b', strict('tsconfig.json', 'c'))
    ])
    expect(plan.intents.map((i) => i.operationId).sort()).toEqual(plan.conflicts[0]?.operationIds)
  })
  test('an eligible candidate without an effect is manual work', async () => {
    const plan = await composeChanges([{ target: target('a'), observed: { ...ready, qualified: true } }])
    expect(plan.intents.map((i) => i.classification)).toEqual(['manual'])
  })
  test('a repeated candidate is listed once', async () => {
    const one = candidate('a', strict('tsconfig.json'))
    expect((await composeChanges([one, one])).intents).toHaveLength(1)
  })
  test('names that fold to the same file collide', async () => {
    const plan = await composeChanges([
      candidate('a', guide('docs/s.md')),
      candidate('b', guide('docs/\u017f.md'))
    ])
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['distinct-effects'])
  })
  const templates: Effect = {
    ...(strict('tsconfig.json') as Extract<Effect, { kind: 'insert-boolean' }>),
    key: 'angularCompilerOptions.strictTemplates'
  }
  const flag = strict('tsconfig.json')
  test.each<[string, ChangeCandidate[]]>([
    ['a missing prerequisite', [candidate('a', flag), candidate('b', templates, [guide('no.md')])]],
    [
      'a prerequisite on the sibling insert',
      [
        candidate('a', flag),
        candidate('b', templates, [guide('g.md')]),
        candidate('c', guide('g.md'), [flag])
      ]
    ]
  ])('a shared file still gets an operation with %s', async (_name, input) => {
    expect((await composeChanges(input)).operations.length).toBeGreaterThan(0)
  })
  test('a dependent of a deferred operation waits instead of conflicting', async () => {
    const plan = await composeChanges([
      candidate('a', flag),
      candidate('b', templates),
      candidate('c', guide('one.md'), [flag]),
      candidate('d', guide('two.md'), [templates])
    ])
    expect(plan.conflicts).toEqual([])
    expect(plan.intents.filter((i) => i.deferred)).toHaveLength(2)
    expect(plan.operations).toHaveLength(2)
  })
  test('an absent prerequisite is reported even when the file is shared', async () => {
    for (const [first, second] of [
      [flag, templates],
      [templates, flag]
    ] as const) {
      const plan = await composeChanges([candidate('a', first, [guide('no.md')]), candidate('b', second)])
      expect(plan.conflicts.map((c) => c.reason)).toEqual(['missing-prerequisite'])
      expect(plan.operations.map((o) => o.effect)).toEqual([second])
    }
  })
  test('a path cannot be both a file and a directory', async () => {
    const plan = await composeChanges([
      candidate('a', guide('docs/A.md')),
      candidate('b', guide('docs/a.md/b.md'))
    ])
    expect(plan.operations).toEqual([])
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['path-collision'])
  })
  test.each<Partial<Observed>>([{ editable: false }, { state: 'contrary' }, { state: 'satisfied' }])(
    'another observation of the same effect blocks it: %j',
    async (change) => {
      const plan = await composeChanges([
        candidate('a', flag),
        { target: target('b'), observed: { ...ready, ...change }, effect: flag }
      ])
      expect(plan.operations).toEqual([])
      expect(plan.conflicts.map((c) => c.reason)).toEqual(['contradictory-observation'])
    }
  )
  test('a file that cannot be edited gets no operation at all', async () => {
    const other: Effect = {
      ...(strict('tsconfig.json') as Extract<Effect, { kind: 'insert-boolean' }>),
      key: 'angularCompilerOptions.strictTemplates'
    }
    const plan = await composeChanges([
      candidate('a', strict('tsconfig.json')),
      candidate('c', other),
      { target: target('b'), observed: { ...ready, editable: false }, effect: strict('tsconfig.json') }
    ])
    expect(plan.operations).toEqual([])
  })
  test('a prerequisite already in place is met', async () => {
    const first = guide('z.md')
    const plan = await composeChanges([
      { target: target('a'), observed: { ...ready, state: 'satisfied' }, effect: first },
      candidate('b', strict('a.json'), [first])
    ])
    expect(plan.conflicts).toEqual([])
    expect(plan.operations.map((o) => [o.effect.path, o.requires])).toEqual([['a.json', []]])
  })
  test.each<[string, Partial<Observed>[]]>([
    ['another observation disagrees', [{ state: 'satisfied' }, { state: 'contrary' }]],
    ['applicability is unknown', [{ state: 'satisfied', applicability: 'unknown' }]]
  ])('a prerequisite is not met when %s', async (_name, changes) => {
    const first = guide('z.md')
    const plan = await composeChanges([
      ...changes.map((change, i) => ({
        target: target('p' + i),
        observed: { ...ready, ...change },
        effect: first
      })),
      candidate('b', strict('a.json'), [first])
    ])
    expect(plan.operations).toEqual([])
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['missing-prerequisite'])
  })
  test('separate cycles are reported separately from their dependents', async () => {
    const [a, b, c, d] = ['a.md', 'b.md', 'c.md', 'd.md'].map(guide) as [Effect, Effect, Effect, Effect]
    const plan = await composeChanges([
      candidate('a', a, [b]),
      candidate('b', b, [a]),
      candidate('c', c, [d]),
      candidate('d', d, [c]),
      candidate('e', guide('e.md'), [a])
    ])
    expect(plan.conflicts.map((x) => [x.reason, x.paths.join()]).sort()).toEqual([
      ['dependency-cycle', 'a.md,b.md'],
      ['dependency-cycle', 'c.md,d.md'],
      ['missing-prerequisite', 'e.md']
    ])
  })
  test('prerequisites come first and are never added silently', async () => {
    const first = guide('z.md')
    const ordered = await composeChanges([candidate('a', strict('a.json'), [first]), candidate('b', first)])
    expect(ordered.operations.map((o) => o.effect.path)).toEqual(['z.md', 'a.json'])
    const absent = await composeChanges([candidate('a', strict('a.json'), [first])])
    expect(absent.operations).toEqual([])
    expect(absent.conflicts.map((c) => c.reason)).toEqual(['missing-prerequisite'])
  })
  test('cycles are rejected', async () => {
    const one = guide('one.md')
    const two = guide('two.md')
    const plan = await composeChanges([candidate('a', one, [two]), candidate('b', two, [one])])
    expect(plan.operations).toEqual([])
    expect(plan.conflicts.map((c) => c.reason)).toEqual(['dependency-cycle'])
  })
  test.each([
    '../x.json',
    '/x.json',
    'a//x.json',
    'a\\x.json',
    'C:/x.json',
    '.git/x.json',
    'a\nb.json',
    'x.ts',
    '.Git/x.json',
    '.GIT/hooks/x.json',
    '.git./x.json',
    '.git /x.json',
    'git~1/x.json',
    '.g\u200cit/x.json',
    'a./x.json',
    'docs/CON.json',
    'NUL.json',
    'docs/com1.x.json',
    'a?.json',
    'a*.json',
    'a<b>.json'
  ])('rejects the path %j', async (path) => {
    await expect(operationId(strict(path))).rejects.toThrow('invalid-effect')
  })
  test('rejects a key, value or kind outside the vocabulary', async () => {
    for (const change of [{ key: 'compilerOptions.noEmit' }, { value: false }, { kind: 'delete' }])
      await expect(operationId({ ...strict('a.json'), ...change } as never)).rejects.toThrow('invalid-effect')
  })
})

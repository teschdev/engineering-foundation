// SPDX-License-Identifier: MPL-2.0
import { test, expect, vi } from 'vitest'
import type { CapabilityImplementation } from '../../packages/contracts/src/index.js'
import { unit, scope } from '../contracts/fixtures.js'
import { a, b, c, implementation, engine, request, multiple, selection, result } from './fixtures.js'

test('missing implementation never becomes missing control', async (): Promise<void> => {
  const run = await engine().run(request)
  expect(run.results).toEqual([])
  expect(run.resolutions[0]?.reason).toBe('no-implementation')
  expect(run.resolutions[0]).not.toHaveProperty('availability')
  expect(run.diagnostics[0]).not.toHaveProperty('availability')
  expect((await engine().run({ ...request, capabilityIds: [unit] })).resolutions[0]?.reason).toBe(
    'unknown-capability'
  )
})
test('only true enters applicability', async (): Promise<void> => {
  for (const [response, reason] of [
    [false, 'unsupported-context'],
    ['unknown', 'compatibility-unknown'],
    ['yes', 'invalid-compatibility'],
    [true, undefined]
  ] as const) {
    const applicability = vi.fn(implementation().applicability)
    const item = implementation(a, { applicability })
    Reflect.set(item, 'supports', () => response)
    const run = await engine(item).run(request)
    expect(run.resolutions[0]?.reason).toBe(reason)
    expect(applicability).toHaveBeenCalledTimes(response === true ? 1 : 0)
    expect(run.results).toHaveLength(response === true ? 1 : 0)
  }
})
const fail = (): never => {
  throw new Error('secret token')
}
const uncertain: readonly [Partial<CapabilityImplementation>, string][] = [
  [{ supports: () => 'unknown' }, 'compatibility-unknown'],
  [{ supports: fail }, 'compatibility-error'],
  [{ applicability: fail }, 'applicability-error'],
  [
    { applicability: () => ({ applicability: 'unknown', limitations: ['No technology'] }) },
    'applicability-unknown'
  ],
  [
    { applicability: () => ({ applicability: 'not-applicable', applicabilityReason: '', limitations: [] }) },
    'invalid-applicability'
  ]
]
test.each(uncertain)(
  'inconclusive candidate blocks automatic selection %#',
  async (changes, reason): Promise<void> => {
    const run = await engine(implementation(), implementation(b, changes)).run(request)
    expect(run.resolutions[0]?.reason).toBe(reason)
    expect(run.results).toHaveLength(0)
    expect(JSON.stringify(run)).not.toContain('secret token')
  }
)
test('explicit non-applicability preserves the reason', async (): Promise<void> => {
  const irrelevant = implementation(b, {
    applicability: () => ({
      applicability: 'not-applicable',
      applicabilityReason: 'Python only',
      limitations: []
    })
  })
  const run = await engine(irrelevant).run(request)
  expect(run.resolutions[0]).toMatchObject({
    reason: 'not-applicable',
    candidates: [{ applicability: { applicabilityReason: 'Python only' } }]
  })
  expect(run.results).toHaveLength(0)
  expect((await engine(irrelevant, implementation()).run(request)).resolutions[0]?.selected).toEqual([a])
})
test('automatic ties never select the first candidate', async (): Promise<void> => {
  const assess = vi.fn(implementation().assess)
  const first = implementation(a, { assess })
  const second = implementation(b)
  const run = await engine(second, first).run(request)
  expect(run).toEqual(await engine(first, second).run(request))
  expect(run.resolutions[0]?.reason).toBe('ambiguous-implementation')
  expect(run.results).toEqual([])
  expect(assess).not.toHaveBeenCalled()
})
test('explicit choices are validated as one set before any assessment', async (): Promise<void> => {
  const assess = vi.fn(implementation().assess)
  const instance = engine(implementation(a, { assess }), implementation(b, { supports: () => false }))
  for (const implementationIds of [[a, b], [a, c], [a, a], []]) {
    const run = await instance.run({ ...request, selections: [{ ...selection, implementationIds }] })
    expect(run.resolutions[0]?.reason).toBe('invalid-selection')
  }
  expect(assess).not.toHaveBeenCalled()
})
test('multiple explicit choices execute sequentially in ID order', async (): Promise<void> => {
  const events: string[] = []
  const first = implementation(a, {
    assess: async () => {
      events.push('start')
      await Promise.resolve()
      events.push('end')
      return result()
    }
  })
  const second = implementation(b, {
    assess: async () => {
      events.push('next')
      return result(b)
    }
  })
  const run = await engine(second, first).run({
    ...multiple,
    scopes: [scope, scope],
    selections: [{ ...selection, implementationIds: [b, a] }]
  })
  expect(events).toEqual(['start', 'end', 'next'])
  expect(run.results.map((x) => x.implementationId)).toEqual([a, b])
  expect(run).toEqual(await engine(first, second).run(multiple))
})

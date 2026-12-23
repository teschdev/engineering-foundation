// SPDX-License-Identifier: MPL-2.0
import type { AssessmentResult } from '../../packages/contracts/src/index.js'
import { test, expect } from 'vitest'
import { capability, unit, scope, workspace, project } from '../contracts/fixtures.js'
import { createAssessmentEngine } from '../../packages/core/src/index.js'
import { a, b, implementation, engine, validation, request } from './fixtures.js'

test('closed registries publish sorted immutable snapshots', (): void => {
  const definition = { ...capability }
  const entry = { ...implementation() }
  const registry = createAssessmentEngine([definition], [implementation(b), entry], validation)
  definition.name = 'changed'
  entry.capabilityId = unit
  entry.id = b
  expect(registry.definition(capability.id)).toEqual(capability)
  expect(registry.definition(unit)).toBeUndefined()
  expect(registry.implementation(a)?.capabilityId).toBe(capability.id)
  expect(registry.implementations.map((item) => item.id)).toEqual([a, b])
  for (const value of [
    registry,
    registry.definitions,
    registry.implementations,
    registry.definition(capability.id),
    registry.implementation(a)
  ])
    expect(Object.isFrozen(value)).toBe(true)
})
test('empty composition has no implicit work', async (): Promise<void> => {
  const empty = createAssessmentEngine([], [], validation)
  expect(empty.implementation(a)).toBeUndefined()
  expect((await empty.run(request)).resolutions).toEqual([])
  expect((await engine(implementation()).run({ ...request, capabilityIds: [] })).results).toEqual([])
})
test('duplicate definitions including different versions fail', (): void => {
  for (const version of ['1.0.0', '2.0.0'])
    expect(() => createAssessmentEngine([capability, { ...capability, version }], [], validation)).toThrow(
      'duplicate-capability'
    )
})
test('invalid definition fails before registration', (): void => {
  expect(() => createAssessmentEngine([{ ...capability, name: '' }], [], validation)).toThrow(
    'invalid-definition'
  )
})
test('duplicate implementation IDs cannot overwrite', (): void => {
  expect(() => engine(implementation(), implementation())).toThrow('duplicate-implementation')
})
test('rejects orphan registration and malformed methods', (): void => {
  expect(() => engine(implementation(a, { capabilityId: unit }))).toThrow('orphan-implementation')
  expect(() => engine(Object.assign(implementation(), { supports: 0 }))).toThrow('invalid-implementation')
})
test('all guards are mandatory', (): void => {
  for (const name of Object.keys(validation)) {
    const guards = { ...validation }
    Reflect.deleteProperty(guards, name)
    expect(() => createAssessmentEngine([], [], guards)).toThrow('missing-validator')
  }
})
test('validator failure aborts the entire run', async (): Promise<void> => {
  const guards = {
    ...validation,
    isResult: (value: unknown): value is AssessmentResult => {
      if (value) throw new Error('broken validation')
      return false
    }
  }
  await expect(createAssessmentEngine([capability], [implementation()], guards).run(request)).rejects.toThrow(
    'validator-failure'
  )
})
test('invalid requests fail before any callbacks', async (): Promise<void> => {
  let count = 0
  const instance = engine(
    implementation(a, {
      supports: (): boolean => {
        count++
        return true
      }
    })
  )
  for (const input of [
    { ...request, scopes: [] },
    { ...request, workspace: { ...workspace, projects: [] } },
    { ...request, workspace: { ...workspace, projects: [project, project] } },
    { ...request, selections: [{ scope, capabilityId: unit, implementationIds: [a] }] }
  ])
    await expect(instance.run(input)).rejects.toThrow()
  expect(count).toBe(0)
})

test('non-boolean validators cannot silently approve data', async (): Promise<void> => {
  const guards = { ...validation }
  Reflect.set(guards, 'isResult', () => 'invalid')
  await expect(createAssessmentEngine([capability], [implementation()], guards).run(request)).rejects.toThrow(
    'validator-failure'
  )
})

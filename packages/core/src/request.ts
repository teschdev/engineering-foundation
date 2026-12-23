// SPDX-License-Identifier: MPL-2.0
import type { AssessmentScope, CapabilityId, Workspace, Technology, TechnologyVersion } from '@eft/contracts'
import type { AssessmentRequest, AssessmentValidators, ImplementationSelection } from './operations.js'
import { byId } from './registry.js'

export function scopeKey(scope: AssessmentScope): string {
  return JSON.stringify([
    scope.workspaceId,
    scope.kind,
    'projectId' in scope ? scope.projectId : null,
    scope.kind === 'module' ? scope.moduleId : scope.kind === 'file' ? scope.relativePath : null
  ])
}

// Fixed tuples compare domain values without depending on object key insertion order.
function technologyKey(item: Technology): string {
  function version(v: TechnologyVersion): readonly string[] {
    return v.state === 'known' ? [v.state, v.value, v.source] : [v.state, v.source ?? '']
  }
  return JSON.stringify([
    item.name,
    item.category,
    item.source,
    version(item.declaredVersion),
    version(item.resolvedVersion),
    version(item.installedVersion)
  ])
}

function technologies(items: readonly Technology[]): Technology[] {
  return [...items].sort((a, b) => byId(a, b) || byId({ id: technologyKey(a) }, { id: technologyKey(b) }))
}

// Exclude cyclic data, accessors and non-JSON objects before recursive schema validation.
// The contract is plain data. This is not a sandbox for executable proxies.
export function plainData(value: unknown): boolean {
  const ancestors = new Set<object>()
  function visit(data: unknown): boolean {
    if (data === null || typeof data === 'string' || typeof data === 'boolean') return true
    if (typeof data !== 'object') return typeof data === 'number' && Number.isFinite(data)
    if (ancestors.has(data)) return false
    const array = Array.isArray(data)
    const prototype: unknown = Object.getPrototypeOf(data)
    if (!array && prototype !== Object.prototype && prototype !== null) return false
    if (array && (prototype !== Array.prototype || Object.keys(data).length !== data.length)) return false
    ancestors.add(data)
    for (const key of Reflect.ownKeys(data)) {
      if (array && key === 'length') continue
      if (array && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= data.length))
        return false
      const field = Object.getOwnPropertyDescriptor(data, key)
      if (typeof key !== 'string' || !field?.enumerable || !('value' in field) || !visit(field.value))
        return false
    }
    ancestors.delete(data)
    return true
  }
  try {
    return visit(value)
  } catch {
    return false
  }
}

// Keep callbacks from changing another target's context. Only validated JSON data is copied.
export function snapshot<T>(value: T): T {
  const copy: T = JSON.parse(JSON.stringify(value))
  function freeze(data: unknown): void {
    if (data && typeof data === 'object') {
      Object.freeze(data)
      for (const child of Object.values(data)) freeze(child)
    }
  }
  freeze(copy)
  return copy
}

export function prepare(
  input: AssessmentRequest,
  defaults: readonly CapabilityId[],
  v: AssessmentValidators
): Required<AssessmentRequest> {
  if (
    !input ||
    !plainData(input) ||
    !Array.isArray(input.scopes) ||
    !input.scopes.length ||
    (input.capabilityIds !== undefined && !Array.isArray(input.capabilityIds)) ||
    (input.selections !== undefined && !Array.isArray(input.selections))
  )
    throw new Error('invalid-request')
  const workspace = input.workspace
  const scopes = new Map<string, AssessmentScope>()
  function check(scope: AssessmentScope): void {
    if (
      !v.isContext({ workspace, scope }) ||
      scope.workspaceId !== workspace.id ||
      ('projectId' in scope && !workspace.projects.some((p) => p.id === scope.projectId))
    )
      throw new Error('invalid-scope')
  }
  for (const scope of input.scopes) {
    check(scope)
    scopes.set(scopeKey(scope), scope)
  }
  const projects = new Set(workspace.projects.map((p) => p.id))
  if (
    projects.size !== workspace.projects.length ||
    workspace.projects.some((p) => p.relationships.some((r) => !projects.has(r.targetProjectId)))
  )
    throw new Error('invalid-projects')
  const ids = [...new Set(input.capabilityIds ?? defaults)].sort()
  if (!ids.every((id) => v.isCapabilityId(id))) throw new Error('invalid-capability-id')
  const selections: readonly ImplementationSelection[] = input.selections ?? []
  for (const item of selections) {
    if (!item) throw new Error('invalid-selection')
    check(item.scope)
    if (!scopes.has(scopeKey(item.scope)) || !ids.includes(item.capabilityId))
      throw new Error('unrequested-selection')
  }
  const ordered: Workspace = {
    ...workspace,
    technologies: technologies(workspace.technologies),
    projects: [...workspace.projects].sort(byId).map((p) => ({
      ...p,
      technologies: technologies(p.technologies),
      relationships: [...p.relationships].sort((a, b) =>
        byId(
          { id: JSON.stringify([a.targetProjectId, a.kind]) },
          { id: JSON.stringify([b.targetProjectId, b.kind]) }
        )
      )
    }))
  }
  return snapshot({
    workspace: ordered,
    scopes: [...scopes.keys()].sort().flatMap((key) => scopes.get(key) ?? []),
    capabilityIds: ids,
    selections
  })
}

// SPDX-License-Identifier: MPL-2.0
import {
  createAudit,
  createPlanner,
  createPolicyEvaluator,
  official,
  type Audit,
  type Check
} from '@eft/assessment'
import { discover, type Discovery } from '@eft/discovery'
import type { EngineeringLayer, PlanningDocument, PolicyEvaluation, PolicyReference } from '@eft/contracts'

export const layers: readonly EngineeringLayer[] = Object.freeze([
  'code-architecture',
  'lint-types-tests',
  'verification',
  'text-instructions'
])
export interface Filters {
  readonly layer?: number
  readonly project?: string
  readonly capability?: string
}
export interface Request {
  readonly command: 'detect' | 'audit' | 'plan'
  readonly root: string
  readonly filters: Filters
}
export interface Context {
  readonly schema: object
  readonly clock?: () => Date
}
type Assessment = {
  readonly audit: Required<Audit>
  readonly policy: PolicyReference
  readonly catalog: readonly (Pick<Check, 'id' | 'layer' | 'name'> & { number: number })[]
  readonly filters: Filters
}
export type Outcome =
  | { readonly command: 'detect'; readonly discovery: Discovery }
  | (Assessment &
      (
        | { readonly command: 'audit'; readonly evaluations: readonly PolicyEvaluation[] }
        | { readonly command: 'plan'; readonly document: PlanningDocument }
      ))
export class OperationError extends Error {}
export class UsageError extends Error {}

function checkRoot(data: Discovery): void {
  for (const code of [
    'invalid-root',
    'unsupported-platform',
    'unreadable-root',
    'entry-limit',
    'project-limit'
  ]) {
    if (data.limitations.includes(code)) throw new OperationError(code)
  }
}
export function validateSelection(command: Request['command'], filters: Filters): void {
  const { layer, capability, project } = filters
  if (
    !['detect', 'audit', 'plan'].includes(command) ||
    (command !== 'audit' && Object.keys(filters).length) ||
    Object.keys(filters).some((k) => !['layer', 'project', 'capability'].includes(k)) ||
    (project !== undefined && !/^project:.+$/u.test(project)) ||
    (layer !== undefined && (!Number.isInteger(layer) || !layers[layer - 1])) ||
    !official.some(
      (c) =>
        (capability === undefined || c.id === capability) &&
        (layer === undefined || c.layer === layers[layer - 1])
    )
  )
    throw new UsageError('invalid-selection')
}

function freeze(value: unknown): void {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
}
export async function execute(request: Request, context: Context): Promise<Outcome> {
  const result = await compose(request, context)
  freeze(result)
  return result
}
async function compose(request: Request, context: Context): Promise<Outcome> {
  const { root, command } = request
  const filters = Object.freeze({ ...request.filters })
  validateSelection(command, filters)
  if (!root || root.includes('\0')) throw new OperationError('invalid-root')
  if (command === 'detect') {
    const discovery = discover(root)
    checkRoot(discovery)
    return { command, discovery }
  }
  const data = await createAudit(context.schema, context.clock)(root)
  checkRoot(data)
  const { workspace, run, limitations } = data
  if (!workspace || !run) throw new OperationError('unrecognized-workspace')
  if (filters.project && !workspace.projects.some((p) => p.id === filters.project))
    throw new UsageError('unknown-project')
  const audit = { workspace, run, limitations }
  const catalog = official.map(({ id, name, layer }) => ({
    id,
    name,
    layer,
    number: layers.indexOf(layer) + 1
  }))
  if (command === 'audit') {
    const evaluator = createPolicyEvaluator(context.schema)
    const definition = evaluator.community(workspace)
    const evaluations = evaluator.evaluate(workspace, run, definition)
    return { command, audit, policy: definition.reference, catalog, filters, evaluations }
  }
  const planner = createPlanner(context.schema)
  const definition = planner.community(audit)
  const document = planner.plan(audit, definition)
  if (!planner.validate(document, audit, definition)) throw new OperationError('invalid-plan')
  return { command, audit, policy: definition.reference, catalog, filters, document }
}

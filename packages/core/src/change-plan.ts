// SPDX-License-Identifier: MPL-2.0
import { canonicalJson, checkBaseline, type Baseline } from './baseline.js'
import { fold, operationId, type ChangeSet, type Operation } from './change.js'
import { insertRisk, maxIndent, type InsertPreview } from './boolean-insert.js'
import { loadedModules, loadRisk, spreadEntry, type LoadPreview } from './config-load.js'
import { documentTemplates, type DocumentPreview } from './document.js'

export const installRisk =
  'Adds a development package with npm, without running its install scripts, and changes the lockfile.'
export interface DependencyPreview {
  readonly path: string
  readonly name: string
  readonly version: string
  readonly risk: typeof installRisk
}
export type Preview = InsertPreview | DocumentPreview | LoadPreview | DependencyPreview
export interface PlannedOperation extends Operation {
  readonly preview: Preview
}
export interface ChangePlanContent {
  readonly baselineSemanticId: string
  readonly contracts: Baseline['content']['contracts']
  readonly eftVersion: string
  readonly policy: Baseline['content']['policy']
  readonly projects: Baseline['content']['coverage']['projects']
  readonly intents: ChangeSet['intents']
  readonly conflicts: ChangeSet['conflicts']
  readonly operations: readonly PlannedOperation[]
}
/** A proposal. It is not consent: applying it needs that, separately. */
export interface ChangePlan {
  readonly format: 'urn:eft:change-plan'
  readonly version: '1.0.0'
  readonly semanticId: string
  readonly digest: string
  readonly createdAt: string
  readonly content: ChangePlanContent
}

async function hash(domain: string, value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(domain + '\0' + canonicalJson(value))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
const textDigest = async (text: string): Promise<string> => {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

const limit = 4096
const fields = {
  insert: ['addedLine', 'after', 'before', 'key', 'line', 'path', 'risk'],
  document: ['content', 'mode', 'path', 'template'],
  load: ['addedLines', 'line', 'path', 'risk'],
  dependency: ['name', 'path', 'risk', 'version']
}
const exactly = (value: object, names: readonly string[]): boolean =>
  canonicalJson(Object.keys(value).sort()) === canonicalJson(names)

/**
 * A preview must show the effect it stands for, and nothing else. The line number is the one
 * value that only the file can confirm, so it is checked for shape alone.
 */
async function shows(operation: PlannedOperation): Promise<boolean> {
  const { effect, preview } = operation
  if (preview.path !== effect.path) return false
  if (effect.kind === 'insert-boolean' || effect.kind === 'replace-boolean') {
    if (!('addedLine' in preview) || preview.key !== effect.key) return false
    const { usedBy, ...shown } = preview
    if (!exactly(shown, fields.insert) || (usedBy !== undefined && !(Array.isArray(usedBy) && usedBy.length)))
      return false
    const { line, before, after, risk, addedLine } = preview
    const name = effect.key.split('.')[1]!
    const replaced = effect.kind === 'replace-boolean'
    return (
      Number.isSafeInteger(line) &&
      line > (replaced ? 0 : 1) &&
      before === (replaced ? false : 'absent') &&
      after === true &&
      risk === insertRisk &&
      (replaced
        ? addedLine === `"${name}": true`
        : new RegExp(`^[ \\t]{1,${maxIndent}}"${name}": ?true,$`, 'u').test(addedLine))
    )
  }
  if (effect.kind === 'add-dependency')
    return (
      'name' in preview &&
      exactly(preview, fields.dependency) &&
      preview.name === effect.name &&
      preview.version === effect.version &&
      preview.risk === installRisk
    )
  if (effect.kind === 'load-config')
    return (
      'addedLines' in preview &&
      exactly(preview, fields.load) &&
      Number.isSafeInteger(preview.line) &&
      preview.line > 0 &&
      preview.risk === loadRisk &&
      canonicalJson(preview.addedLines) === canonicalJson([loadedModules[effect.style].line, spreadEntry])
    )
  return (
    'content' in preview &&
    exactly(preview, fields.document) &&
    preview.mode === '0644' &&
    Object.hasOwn(documentTemplates, preview.template) &&
    preview.content === documentTemplates[preview.template] &&
    (await textDigest(preview.content)) === effect.contentDigest
  )
}
/** The parts of a plan have to tell the same story as each other. */
async function checkContent(content: ChangePlanContent): Promise<void> {
  const { intents, operations, conflicts } = content
  const lists = [
    intents,
    operations,
    conflicts,
    ...operations.flatMap((o) => [o.targets, o.requires]),
    ...conflicts.flatMap((c) => [c.operationIds, c.paths])
  ]
  if (lists.some((list) => list.length > limit)) throw Error('plan-too-large')
  const rejected = new Set(conflicts.flatMap((c) => c.operationIds))
  const known = new Set<string>()
  // Indexed once: a plan at the size limit must not cost a scan per entry.
  const wanted = new Set(
    intents.flatMap((i) => (i.deferred ? [] : [canonicalJson([i.operationId, i.target])]))
  )
  const planned = new Map<string, Set<string>>()
  const files: string[] = []
  for (const operation of operations) {
    const { id, effect, requires, targets } = operation
    if (id !== (await operationId(effect))) throw Error('plan-operation-mismatch')
    if (!(await shows(operation))) throw Error('plan-preview-mismatch')
    // Order is meaningful: prerequisites come first.
    if (new Set(requires).size !== requires.length || !requires.every((r) => known.has(r)))
      throw Error('plan-order-mismatch')
    known.add(id)
    files.push(fold(effect.path))
    if (rejected.has(id) || !targets.length) throw Error('plan-intent-mismatch')
    const keys = new Set(targets.map((target) => canonicalJson(target)))
    if (!targets.every((target) => wanted.has(canonicalJson([id, target]))))
      throw Error('plan-intent-mismatch')
    planned.set(id, keys)
  }
  const named = new Set(intents.flatMap((i) => (i.classification === 'conflicting' ? [i.operationId] : [])))
  if (![...rejected].every((id) => named.has(id))) throw Error('plan-intent-mismatch')
  // One operation per file, and no path that is both a file and a directory.
  if (files.some((file, i) => files.some((other, j) => i !== j && (other + '/').startsWith(file + '/'))))
    throw Error('plan-order-mismatch')
  for (const intent of intents) {
    const { operationId: id, classification, deferred, target } = intent
    if (id === null) {
      if (deferred) throw Error('plan-intent-mismatch')
      continue
    }
    const operation = planned.get(id)
    const holds =
      classification === 'conflicting'
        ? rejected.has(id) && !operation && !deferred
        : (classification === 'assisted' || classification === 'automatic-after-consent') &&
          (deferred ? !operation && !rejected.has(id) : !!operation?.has(canonicalJson(target)))
    if (!holds) throw Error('plan-intent-mismatch')
  }
}
function checkTime(createdAt: string): void {
  const time = new Date(createdAt)
  if (!/^\d{4}-/u.test(createdAt) || Number.isNaN(time.getTime()) || time.toISOString() !== createdAt)
    throw Error('invalid-plan-time')
}

export async function sealPlan(
  baseline: Baseline,
  changes: ChangeSet,
  previews: readonly Preview[],
  createdAt: string
): Promise<ChangePlan> {
  await checkBaseline(baseline)
  checkTime(createdAt)
  const observed = new Set(baseline.content.observations.map((o) => canonicalJson([o.scope, o.capabilityId])))
  if (!changes.intents.every((i) => observed.has(canonicalJson([i.target.scope, i.target.capabilityId]))))
    throw Error('unknown-target')
  const operations: PlannedOperation[] = []
  for (const operation of changes.operations) {
    const matches = new Map<string, Preview>()
    for (const candidate of previews)
      if (await shows({ ...operation, preview: candidate })) matches.set(canonicalJson(candidate), candidate)
    // Two different previews of one effect would make the plan depend on their order.
    const [preview, other] = matches.values()
    if (!preview || other) throw Error('plan-preview-mismatch')
    operations.push({ ...operation, preview })
  }
  const content: ChangePlanContent = {
    baselineSemanticId: baseline.semanticId,
    contracts: baseline.content.contracts,
    eftVersion: baseline.content.eftVersion,
    policy: baseline.content.policy,
    projects: baseline.content.coverage.projects,
    intents: changes.intents,
    conflicts: changes.conflicts,
    operations
  }
  await checkContent(content)
  const body = {
    format: 'urn:eft:change-plan' as const,
    version: '1.0.0' as const,
    semanticId: await hash('eft-change-plan-content-v1', content),
    createdAt,
    content
  }
  return { ...body, digest: await hash('eft-change-plan-v1', body) }
}

/** Detects corruption and inconsistency. A digest is not a signature. */
export async function checkPlan(plan: ChangePlan): Promise<void> {
  const { digest, ...body } = plan
  if (body.format !== 'urn:eft:change-plan' || body.version !== '1.0.0') throw Error('invalid-change-plan')
  checkTime(body.createdAt)
  if (body.semanticId !== (await hash('eft-change-plan-content-v1', body.content)))
    throw Error('plan-digest-mismatch')
  if (digest !== (await hash('eft-change-plan-v1', body))) throw Error('plan-digest-mismatch')
  await checkContent(body.content)
}

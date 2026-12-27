// SPDX-License-Identifier: MPL-2.0
import { canonicalJson, checkBaseline, type Baseline } from './baseline.js'
import { operationId, type ChangeSet, type Operation } from './change.js'
import type { InsertPreview } from './boolean-insert.js'
import { documentTemplates, type DocumentPreview } from './document.js'

export type Preview = InsertPreview | DocumentPreview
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
/** A proposal. It is not consent, and nothing in EFT applies it. */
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

/** A preview must show exactly the effect it stands for, and nothing else. */
async function shows(operation: PlannedOperation): Promise<boolean> {
  const { effect, preview } = operation
  if (preview.path !== effect.path) return false
  if (effect.kind === 'insert-boolean') {
    if (!('addedLine' in preview) || preview.key !== effect.key) return false
    const name = effect.key.split('.')[1]!
    return new RegExp(`^[ \\t]+"${name}": ?true,$`, 'u').test(preview.addedLine)
  }
  return (
    'content' in preview &&
    preview.content === documentTemplates[preview.template] &&
    (await textDigest(preview.content)) === effect.contentDigest
  )
}
async function checkContent(content: ChangePlanContent): Promise<void> {
  const known = new Set<string>()
  for (const operation of content.operations) {
    if (operation.id !== (await operationId(operation.effect))) throw Error('plan-operation-mismatch')
    if (!(await shows(operation))) throw Error('plan-preview-mismatch')
    // Order is meaningful: prerequisites come first, and one file has one operation.
    if (!operation.requires.every((id) => known.has(id))) throw Error('plan-order-mismatch')
    known.add(operation.id)
  }
  if (new Set(content.operations.map((o) => o.effect.path.toUpperCase())).size !== content.operations.length)
    throw Error('plan-order-mismatch')
}

export async function sealPlan(
  baseline: Baseline,
  changes: ChangeSet,
  previews: readonly Preview[],
  createdAt: string
): Promise<ChangePlan> {
  await checkBaseline(baseline)
  const observed = new Set(baseline.content.observations.map((o) => canonicalJson([o.scope, o.capabilityId])))
  if (!changes.intents.every((i) => observed.has(canonicalJson([i.target.scope, i.target.capabilityId]))))
    throw Error('unknown-target')
  const operations: PlannedOperation[] = []
  for (const operation of changes.operations) {
    let preview: Preview | undefined
    for (const candidate of previews)
      if (await shows({ ...operation, preview: candidate })) preview ??= candidate
    if (!preview) throw Error('plan-preview-mismatch')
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
  if (body.semanticId !== (await hash('eft-change-plan-content-v1', body.content)))
    throw Error('plan-digest-mismatch')
  if (digest !== (await hash('eft-change-plan-v1', body))) throw Error('plan-digest-mismatch')
  await checkContent(body.content)
}

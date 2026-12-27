// SPDX-License-Identifier: MPL-2.0
import type { AssessmentScope } from '@eft/contracts'

export interface BaselineEvidence {
  readonly type: string
  readonly source: string
  readonly description: string
  readonly location?: string
  readonly payload?: Readonly<Record<string, unknown>>
}
export interface BaselineObservation {
  readonly scope: AssessmentScope
  readonly capabilityId: string
  readonly implementationId: string | null
  readonly state: Readonly<Record<string, string>> | null
  readonly reason: string | null
  readonly limitations: readonly string[]
  readonly evidence: readonly BaselineEvidence[]
  readonly findings: readonly BaselineFinding[]
}
export interface BaselineFinding {
  readonly code: string
  readonly category: string
  readonly severity: string
  readonly evidence: readonly BaselineEvidence[]
}
export interface BaselineDecision {
  readonly scope: AssessmentScope
  readonly capabilityId: string
  readonly requirement: string
  readonly expectedAssurance: string
  readonly compliance: string
  readonly reasons: readonly string[]
}
export interface BaselineContent {
  readonly contracts: 'urn:eft:domain:v1'
  readonly eftVersion: string
  readonly policy: { readonly policyId: string; readonly policyVersion: string }
  readonly coverage: {
    readonly limitations: readonly string[]
    readonly projects: readonly { readonly id: string; readonly path: string }[]
  }
  readonly observations: readonly BaselineObservation[]
  readonly decisions: readonly BaselineDecision[]
}
export interface BaselineRevision {
  readonly id: string
  readonly source: string
}
/** Identifiers from the captured run. They trace entries back to it and never take part in comparison. */
export interface BaselineReference {
  readonly scope: AssessmentScope
  readonly capabilityId: string
  readonly implementationId: string | null
  readonly evidenceIds: readonly string[]
  readonly findingIds: readonly string[]
}
export interface Baseline {
  readonly format: 'urn:eft:baseline'
  readonly version: '1.0.0'
  readonly semanticId: string
  readonly digest: string
  readonly capturedAt: string
  readonly revision?: BaselineRevision
  readonly references: readonly BaselineReference[]
  readonly content: BaselineContent
}
export type Change = 'equal' | 'added' | 'removed' | 'changed' | 'incomparable'
export interface Compared {
  readonly scope: AssessmentScope
  readonly capabilityId: string
  readonly implementationId?: string | null
  readonly change: Change
}
export interface Comparison {
  readonly incompatibility: 'format' | 'contracts' | 'eft-version' | 'policy' | null
  readonly observations: readonly Compared[]
  readonly decisions: readonly Compared[]
}

/** Canonical encoding v1: JSON without spaces, object keys in UTF-16 code unit order, arrays as given. */
export function canonicalJson(input: unknown): string {
  if (typeof input === 'number' && !Number.isFinite(input)) throw Error('unsafe-number')
  if (!input || typeof input !== 'object') return JSON.stringify(input) ?? 'null'
  if (Array.isArray(input)) return '[' + input.map(canonicalJson).join(',') + ']'
  // Written by hand: an object would move integer-like keys ahead of the documented order.
  const members = Object.entries(input)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => JSON.stringify(key) + ':' + canonicalJson(value))
  return '{' + members.join(',') + '}'
}
async function hash(domain: string, value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(domain + '\0' + canonicalJson(value))
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return 'sha256:' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
function scopeKey(scope: AssessmentScope): string {
  return canonicalJson(scope)
}
const observationKey = (x: BaselineObservation): string =>
  canonicalJson([scopeKey(x.scope), x.capabilityId, x.implementationId])
const decisionKey = (x: Pick<BaselineDecision, 'scope' | 'capabilityId'>): string => canonicalJson([scopeKey(x.scope), x.capabilityId])

function ordered<T>(items: readonly T[], key: (item: T) => string): T[] {
  return items
    .map((item) => [key(item), item] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, item]) => item)
}
/** Removes incidental order, so equal observations always encode to equal bytes. */
export function normalizeContent(content: BaselineContent): BaselineContent {
  const sorted = (items: readonly string[]): string[] => [...items].sort()
  return {
    ...content,
    coverage: {
      limitations: sorted(content.coverage.limitations),
      projects: ordered(content.coverage.projects, (p) => p.id)
    },
    observations: ordered(
      content.observations.map((o) => ({
        ...o,
        limitations: sorted(o.limitations),
        evidence: ordered(o.evidence, canonicalJson),
        findings: ordered(
          o.findings.map((f) => ({ ...f, evidence: ordered(f.evidence, canonicalJson) })),
          canonicalJson
        )
      })),
      observationKey
    ),
    decisions: ordered(
      content.decisions.map((d) => ({ ...d, reasons: sorted(d.reasons) })),
      decisionKey
    )
  }
}
export async function sealBaseline(
  content: BaselineContent,
  capturedAt: string,
  extra: { readonly revision?: BaselineRevision; readonly references?: readonly BaselineReference[] } = {}
): Promise<Baseline> {
  const normal = normalizeContent(content)
  const body = {
    format: 'urn:eft:baseline' as const,
    version: '1.0.0' as const,
    semanticId: await hash('eft-baseline-semantic-v1', normal),
    capturedAt,
    ...(extra.revision === undefined ? {} : { revision: extra.revision }),
    references: ordered(extra.references ?? [], canonicalJson),
    content: normal
  }
  return { ...body, digest: await hash('eft-baseline-transport-v1', body) }
}
/** Checks a structurally valid baseline. A matching digest detects change, not who produced the file. */
export async function checkBaseline(baseline: Baseline): Promise<void> {
  const { digest, ...body } = baseline
  if (digest !== (await hash('eft-baseline-transport-v1', body))) throw Error('digest-mismatch')
  if (baseline.semanticId !== (await hash('eft-baseline-semantic-v1', baseline.content)))
    throw Error('identity-mismatch')
  if (canonicalJson(baseline.content) !== canonicalJson(normalizeContent(baseline.content)))
    throw Error('unordered-content')
  const { observations, decisions } = baseline.content
  if (
    new Set(observations.map(observationKey)).size !== observations.length ||
    new Set(decisions.map(decisionKey)).size !== decisions.length
  )
    throw Error('duplicate-entry')
}
export function compareBaselines(before: Baseline, after: Baseline): Comparison {
  const a = before.content
  const b = after.content
  const incompatibility =
    before.format !== after.format || before.version !== after.version
      ? 'format'
      : a.contracts !== b.contracts
        ? 'contracts'
        : a.eftVersion !== b.eftVersion
          ? 'eft-version'
          : canonicalJson(a.policy) !== canonicalJson(b.policy)
            ? 'policy'
            : null
  const sameCoverage = canonicalJson(a.coverage.limitations) === canonicalJson(b.coverage.limitations)
  // Reasons that describe the project. Any other reason means resolving or running failed.
  const settled = [
    'not-applicable',
    'unsupported-context',
    'no-implementation',
    'applicability-unknown',
    'compatibility-unknown',
    'ambiguous-implementation'
  ]
  function failed(entry: object | undefined): boolean {
    const reason = (entry as { reason?: string | null } | undefined)?.reason
    return !!reason && !settled.includes(reason)
  }
  // Evidence beyond the limit was dropped, so equal entries do not show that nothing changed.
  function truncated(entry: object | undefined): boolean {
    return !!(entry as { limitations?: readonly string[] } | undefined)?.limitations?.includes('evidence-limit')
  }
  function compare<T extends { scope: AssessmentScope; capabilityId: string }>(
    left: readonly T[],
    right: readonly T[],
    key: (item: T) => string,
    identity: (item: T) => Omit<Compared, 'change'>,
    unreliable: (item: T) => boolean = () => false
  ): Compared[] {
    const old = new Map(left.map((x) => [key(x), x]))
    const now = new Map(right.map((x) => [key(x), x]))
    return [...new Set([...old.keys(), ...now.keys()])].sort().map((id) => {
      const x = old.get(id)
      const y = now.get(id)
      let change: Change
      const item = (y ?? x) as T
      if (incompatibility || failed(x) || failed(y) || unreliable(item)) change = 'incomparable'
      else if (x && y)
        change =
          canonicalJson(x) !== canonicalJson(y)
            ? sameCoverage
              ? 'changed'
              : 'incomparable'
            : truncated(x)
              ? 'incomparable'
              : 'equal'
      // Absence proves nothing when the side lacking the entry had partial coverage.
      else if (x) change = b.coverage.limitations.length ? 'incomparable' : 'removed'
      else change = a.coverage.limitations.length ? 'incomparable' : 'added'
      return { ...identity(item), change }
    })
  }
  // A capability that gains or loses every implementation is one entry that changed.
  const unselected = new Set(
    [...a.observations, ...b.observations]
      .filter((o) => o.implementationId === null)
      .map((o) => canonicalJson([scopeKey(o.scope), o.capabilityId]))
  )
  const pairing = (o: BaselineObservation): string => {
    const shared = canonicalJson([scopeKey(o.scope), o.capabilityId])
    return unselected.has(shared) ? shared : observationKey(o)
  }
  const observations = compare(a.observations, b.observations, pairing, (x) => ({
    scope: x.scope,
    capabilityId: x.capabilityId,
    implementationId: x.implementationId
  }))
  // A decision is only as comparable as the observations it was taken from.
  const doubtful = new Set(
    observations.filter((o) => o.change === 'incomparable').map((o) => decisionKey(o))
  )
  return {
    incompatibility,
    observations,
    decisions: compare(
      a.decisions,
      b.decisions,
      decisionKey,
      (x) => ({ scope: x.scope, capabilityId: x.capabilityId }),
      (x) => doubtful.has(decisionKey(x))
    )
  }
}

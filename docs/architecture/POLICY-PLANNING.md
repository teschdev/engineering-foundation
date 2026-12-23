# M5 policy evaluation and change planning

The private library composes [passive assessment](PASSIVE-ASSESSMENT.md)
with the [domain contracts](../specifications/DOMAIN-CONTRACTS.md). The
caller supplies the trusted EFT schema. Only the initial audit reads the tree.

```ts
import { createPlanner } from '@eft/assessment'

const planner = createPlanner(trustedEftV1Schema)
const { audit, document } = await planner.auditAndPlan(canonicalRoot, 'community')
const selected = planner.community(audit)
const valid = planner.validate(document, audit, selected)
const alternative = planner.plan(audit, anotherValidatedDefinition)
```

Use the original audit for subsequent comparisons. Missing workspace or run
stops planning. A missing result inside a valid run can still produce a
decision. Validation checks the closed schema and recomputes derived values
from the same observations. Callers should retain the audit for provenance.
This API has no executor, persistence, gate, CLI or reporting engine.

## Resolution and trust

One explicit definition per call. The materialized requirement IDs are unique
within the collection and each capability and scope pair can occur once.
Versions must agree. Duplicates, contradictory requirements, unknown checks,
unsupported parameters and invalid references fail before comparison.
Order cannot select a winner. Community identity is reserved for the approved
matrix. Module and file scopes remain outside this release.

The Core validates the M2 run and local links, reuses M2 consistency and
consolidation checks and returns immutable decisions. It retains the original
seven dimensions in the source audit. The separate compliance value belongs
to the selected policy. Preexisting compliance is never a decision input.
The assessment package supplies strict AJV validators and interprets the
official M4 observation tags, types and payloads. Evidence is local to the
implementation, capability, workspace and project. Findings provide context.
Neither free text nor finding severity determines the truth of a property.

## Decision matrix

Rows describe the relevant property. A demonstrated violation takes
precedence over other unresolved properties. Preserve both reasons. Conflicting
implementations never select the most favorable answer.

| Case | Condition | Derived result |
|---|---|---|
| L, V, X | Invalid definition, unsupported parameter or broken reference | Reject input |
| O | Disabled, regardless of existing controls | not-applicable, disabled |
| D | M2 establishes irrelevance | not-applicable, outside-scope |
| C, P, Q | Unknown applicability, absent assessment or operational error | unknown |
| U | Unresolved conflicting results | unknown |
| A, M | Required or recommended presence proven missing | noncompliant |
| N | Optional absence proven | compliant, optional-absent |
| B, K | Required presence or property unresolved | unknown |
| E | All requested properties and configuration established | compliant |
| F, W | Only configuration or stale observations for a current obligation | unknown |
| G | Technical obligation demonstrably absent in the selected context | noncompliant |
| H | Healthy mandatory control rejects project | Execution fails if success required, enforcement evaluated separately |
| I | Current execution required and no current decision | unknown |
| J, T | Specific verified fact even in partial assessment | Compare its value, preserve remaining limitations |
| R, S | Demonstrably unhealthy control when health required | noncompliant even with a passing run |

Assurance is property specific. A verified negative fact may disprove the
requirement. A stronger guarantee cannot be inferred from the passive ceiling.
A target of none requires presence only. Unknown is never a target. Optional
controls that exist are evaluated against their declared expectations.
Disabled produces no action. Required and recommended have different priority,
neither changes a branch rule or exit code.

### Community 0.1.0

Identity `eft.community`. L means each project or the workspace when no
projects exist. W means workspace only. No root fallback for child projects.
Applicability comes from M2, including ambiguous Nx projects. Local checks
respect the [M4 evidence limits](PASSIVE-ASSESSMENT.md). Empty parameters are
the default. The following matrix is normative for this release.

| Capability | Level | Assurance | Scope | Parameter or evidence needed |
|---|---|---|---|---|
| architecture.circular-dependencies | recommended | verified | L | allowCycles=false. A cycle witness disproves, absence requires full analyzed graph |
| architecture.module-boundaries | optional | configured | L | respectDeclaredRestrictions=true. Compare resolvable literal restrictions |
| architecture.structural-consistency | optional | configured | L | Confirm declared source layout, infer no architecture |
| angular.compatibility | required | verified | L | requireCompatibleVersions=true. Same-origin matrix pairs for supported Angular |
| quality.lint | required | configured | L | Visible enabled lint rules |
| quality.type-safety | required | verified | L | strictNullChecks=true and noImplicitAny=true across effective TypeScript configurations |
| angular.template-type-safety | recommended | verified | L | strictTemplates=true for Angular targets |
| quality.unit-tests | required | configured | L | Recognized script or runner and selection configuration |
| quality.test-coverage | recommended | configured | L | Explicitly enabled measurement, no minimum percentage |
| verification.build | required | configured | L | Recognized script or declared build target |
| verification.ci | required | configured | W | Identifiable verification step in an unconditional job |
| verification.security | recommended | configured | W | Recognized scanner declaration, no safety verdict |
| verification.required-checks | recommended | enforced | W | Authoritative mandatory blocking evidence |
| documentation.architecture | recommended | configured | W | Nonempty architecture record |
| documentation.agent-instructions | optional | configured | W | Nonempty scoped instructions when present |
| documentation.engineering-rules | recommended | configured | W | Nonempty engineering guidance |

For TypeScript and Angular template flags, unsafe-path keeps a positive
decision unknown unless the audit also records unsafe-path-probes-only.
That marker requires every blocked path to be a dependency probe. A blocked
configuration or mixed inventory remains inconclusive even for verified
assurance with an empty parameter object. A directly observed
false flag can still disprove a requirement.

Options are boolean. Effective compiler and template flags also accept false
in injected policies. The other domain switches support the values above.
Injected policies can request requireSuccessfulExecution=true or
requireHealthyControl=true for lint, unit tests, build, CI and security.
The passive adapters produce neither current execution nor control health.
Unsupported percentages, expressions and arbitrary keys are rejected.

For a trusted producer, completed static absence requires missing availability,
none assurance and an unlimited linked static fact with absent=true.
Current command or test evidence requires current=true, no limitations and
outcome or health matching the corresponding assessment dimension. Enforced
requires an external-state mandatory-blocking fact with current=true,
mandatory=true and matching enforced assurance. An authoritative false value
can disprove blocking. Authentication and revision binding remain the trusted
producer's responsibility. A payload tag alone cannot authenticate a source.
The passive adapters do not manufacture these attestations.

GOV-001 has no exception. Successful CI, a COMMENTED review, a human merge
and accepted risk cannot prove mandatory blocking. The default plan treats
M4 protection evidence as historical. For a retrospective negative decision,
createPolicyEvaluator accepts an explicit ProtectionSnapshot matching the
revision and observation time of the supplied main observation. Only that
snapshot can establish historical absence. It does not update current state.

## Gaps and actions

Follow recommendation gapIds to Gap.evaluationId and then the scoped
requirement, evidenceIds, findingIds, limitations and policy reference.
Proven absence yields a control gap. Configuration, execution and health
mismatches yield configuration gaps with distinct reasons. Proven absence
of required blocking yields enforcement. Outstanding verification yields
verification. Insufficient information or conflicts yield evidence. Missing
or failed assessment yields assessment. Satisfied and inapplicable rules have
no gaps. No additional finding is manufactured.

Investigate or verify uncertainty before suggesting repairs. Correct specific
mismatches, configure missing controls, strengthen demonstrably absent
obligations and document missing guidance. Equivalent actions within a scoped
requirement share all their origins. Never coalesce different project targets.
Conflicting subjects, duplicate recommendations, orphan, cross-scope, self
and cyclic dependencies are rejected. A demonstrated health failure precedes
dependent verification. There is no prescribed sequence across layers.

| Requirement | Demonstrated gap | Information needed |
|---|---|---|
| required | high | medium |
| recommended | medium | low |
| optional | low | informational |

Ready prerequisites come first. Within a priority the stronger obligation
precedes the weaker one, followed by stable scoped IDs. No maturity score,
estimate or implicit clock. The plan ID identifies a policy and target set,
not a content digest or execution record. Its sorted scope and capability
pairs omit opaque requirement IDs. The same input budget applies to the
derived document before return and on revalidation, including JSON escaping.

## Safety and limits

Only plain, bounded data crosses the API. Existing limits include 128 projects,
129 scopes, 16 official checks and 256 evidence items per execution. Limit
the run to 2,064 target entries and four diagnostics per target on average.
The in-memory traversal budget is 64 levels, four million visited values,
64 Mi characters in aggregate and one Mi character per string or key.
This bounds recursive validation and repeated copies of inventory metadata.
Policy and requirement IDs have 512 and 4,096 character budgets respectively
because derived trace IDs repeat them. Limit violations reject the input.
Accessors, prototype keys, cycles and non-JSON objects are rejected. Executable
proxies are outside the data boundary. Preserve the M3 stable-tree assumption.

Plans carry references and controlled guidance. Identifiers, filenames and
limitations can be sensitive metadata. Consumers must treat them as inert
data and protect them like the source audit. Do not supply secrets in IDs or
limitations. No raw evidence payloads, project instructions or scripts become
actions. M6 owns presentation and CLI. M7 owns additional hardening.

# Assessment engine

Use `createAssessmentEngine(definitions, implementations, validators)` from
`@eft/core` and await `engine.run(request)`. The [public entry](../../packages/core/src/index.ts)
lists the operational types. [Test composition](../../tests/core/fixtures.ts)
shows how to provide validators using the existing v1 schema. Only test
implementations shipped in M2. See [passive composition](PASSIVE-ASSESSMENT.md) for M4.

## Composition and migration

Composition first registers [definitions](../specifications/DOMAIN-CONTRACTS.md),
then implementations. IDs must be unique within each registry. Only one version
per capability is active. A second registration, even if identical, an invalid
definition, missing callback, missing guard or orphan implementation prevents
construction. Empty registries are valid. The engine exposes sorted frozen
arrays and lookup functions returning undefined on a miss. Metadata and
callback references are captured. Methods keep their original receiver.
Mutable state inside a callback remains the implementer's responsibility.
Recompose to change registrations.

Two behavioral signatures have widened. Existing implementations returning
booleans and plain AssessmentResult values still work. Update callers that
assumed binary support or directly accessed the result.

```ts
const compatibility = implementation.supports(context)
if (compatibility === true) {
  const relevance = implementation.applicability(context)
  if (relevance.applicability === 'applicable') {
    const output = await implementation.assess(context)
    const result = 'result' in output ? output.result : output
    const findings = 'result' in output ? output.findings : []
  }
}
```

This example illustrates type narrowing. Use the engine for selection and
validation. The string `unknown` is truthy. Never use it as a boolean.
The operational CapabilityExecutionResult has exactly two fields, `result`
and `findings`. Each component remains independently representable with v1.
The envelope and AssessmentRun are in-memory operations outside DomainDocument.
Do not serialize them as AssessmentResult. No wire version changed.

## Requests and resolution

Provide a known workspace, at least one scope, optional capability IDs and
optional selections keyed by full scope and capability ID. Omitted IDs select
all definitions. An empty ID list requests no work. Repeated scopes and
capability IDs collapse. Invalid context, duplicate projects, unknown project
links, incorrect owners and selections outside the requested targets reject
the request. File and module identities are supplied by the caller. No
filesystem access or discovery occurs.

For each target the resolution records candidates, selected IDs and any
reason for skipping execution. Diagnostics carry phase, code and target,
including the implementation ID when applicable.

| Observation | Decision |
|---|---|
| Unknown definition or no implementation | Record the distinct reason and skip |
| supports returns false | Exclude the candidate without inferring non-applicability |
| supports returns unknown, invalid data or throws | Record uncertainty or error. Block automatic selection |
| supports returns true | Ask for applicability |
| Not applicable with reason | Keep the reason and exclude that candidate |
| Unknown, malformed or throwing applicability | Keep limitations or report a fault. Block automatic selection |
| Exactly one eligible candidate and no unresolved alternative | Run it |
| Several eligible candidates | Report ambiguity without ranking |
| Explicit selection | Consider only the named implementations. Require one nonempty selection per selected target, unique matching IDs and eligibility for every member before calling assess |

Failure of a selection leaves other targets independent. A skip produces
no synthetic Assessment. Lack of an implementation says nothing about control
availability or compliance. Multiple selected implementations run separately.
For the same capability and scope, the engine flags opposing present and
missing observations. It also flags compliant and noncompliant conclusions
for the same policy ID and version. Inconclusive compliance values do not
participate in this comparison. Each affected execution receives one
conflicting-results diagnostic, even if both contradictions apply. All
observations retain their provenance. The engine does not choose a winner.
Other differences can represent complementary evidence and remain separate.

## Execution, validation and consolidation

Calls are sequential. A thrown or rejected assessment adds an execution
diagnostic and processing continues. Exception messages and stacks are not
copied. Implementations must provide sanitized public data. A callback runs
in process and can block indefinitely. There is no isolation from hostile
code, cancellation, retry, clock, ID generator or external command runner.

1. Supply synchronous guards for definitions, capability and implementation
   IDs, contexts, applicability, results and findings. Guards are trusted,
   pure composition dependencies. A throw or non-boolean verdict aborts the
   operation. A false result for a callback's data rejects only that output.
   Use plain JSON data. Cycles and accessors are rejected before recursive
   schema checks. Hybrid or malformed envelopes fail as a unit.
2. Require the selected implementation ID even though v1 permits omission.
   Check capability ID, all scope fields, applicable status and a result
   other than not-assessed. Each evidence record and finding must match the
   target. Evidence references must be unique and resolve inside that result.
3. Check baseline assurance constraints only on referenced evidence. Human
   confirmation, AI, file or configuration records alone cannot establish
   verified or enforced assurance. For enforced claims M2 conservatively
   requires a referenced external-state or static-analysis observation,
   since a successful run alone cannot demonstrate a mandatory gate. This
   minimum can exclude other evidence strategies. Its presence never proves
   actual blocking. Implementations own authority, freshness and sufficiency.
   The engine never promotes an assurance level or computes policy compliance.
   Definite compliance claims require a policy reference. Their truth remains
   the producer's responsibility. Use unknown for an unevaluated policy.
4. Only locally valid executions participate in run-wide collisions. Exclude
   all owners of duplicate evidence or finding IDs in their respective
   namespaces. Since references are local, retaining an independent execution
   cannot strand a reference to a removed record. Diagnostics remain distinct
   from project findings. Each accepted execution carries its own findings,
   evidence, implementation, capability and complete scope. A failing control
   execution can retain healthy control status and valid evidence.

## Determinism and boundaries

The engine snapshots and freezes contexts and copies accepted data before
calling the next implementation. Scope identity uses a JSON tuple of workspace,
kind, project and local identity. Scope keys and IDs use ordinal string order.
Projects, technologies and relationships are normalized. Equal technology IDs
are ordered by fixed tuples of name, category, source and declared, resolved
and installed version values, independent of object key order. Registrations and
explicit choices never decide precedence by insertion order. Evidence,
references and findings are sorted by ID. Diagnostics follow traversal and
then consolidation order. Arrays inside payloads, limitations, timestamps
and producer-supplied metadata retain their meaning. Results are reproducible
for deterministic callbacks and equivalent inputs. Object key order is not
a promise of canonical byte serialization.

M3 can supply discovered context. M5 can consume traceable observations for
policy evaluation. Neither behavior is implemented here. The engine never
reads a project, infers technology rules, scores a workspace or applies fixes.

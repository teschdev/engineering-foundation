# Domain contracts v1

Consumers import types only from `@eft/contracts`. The package has no runtime
dependencies. Its explicit entry exports immutable views of generated data
and the separate [behavioral contract](../../packages/contracts/src/capability-implementation.ts).
Readonly is a compiler guarantee. Objects are not frozen at runtime.

## Data and references

The [v1 schema](../../schemas/v1/domain.schema.json) defines the exact fields,
required properties, alternatives and literal values. The following table
describes the boundaries of each model.

| Model | Meaning and references |
|---|---|
| Workspace | Logical location, zero or more known projects, shared technologies and optional metadata. An empty collection makes no claim about undiscovered projects. |
| Project, ProjectRelationship | A named unit with workspace-relative path, open kind, technologies and directed links to project IDs in the same workspace. Use `.` for the root. |
| Technology, TechnologyVersion | Open identity, category and source. Preserve declared constraints, resolved and installed values separately. Known values carry their own provenance. Unknown values need no placeholder version. |
| AssessmentScope | Workspace ID always required. Project and module scopes identify their owner. File paths are workspace-relative even with an optional project. Shared files can omit project. |
| CapabilityDefinition | Stable qualified ID, name, description, layer, open category and version. The four layer literals follow the order in the product vision. |
| Policy, PolicyReference | A versioned requirement on one capability and scope, with an objective assurance target and declarative parameters. References pair policy ID and version. Disabled remains a policy setting. |
| AssessmentContext | Workspace and scope supplied to an implementation. No filesystem or execution handle. |
| ApplicabilityResult | Applicability, rationale and limitations. Both this result and Assessment require a nonblank reason for non-applicability. |
| Assessment, AssessmentError | Seven independent dimensions, capability, scope, optional implementation and policy reference, evidence IDs, limitations and optional operational error details. |
| Evidence | Scoped observation with capability ID, type, producer/source, description, UTC collection time and limitations. Supply original observation time and provenance for historical results and state freshness limitations. |
| AssessmentResult | An assessment and its supporting evidence. Resolve IDs within the result or a clearly identified enclosing collection. |
| Finding | Instance ID and stable code, capability, scope, severity, category, evidence IDs, limitations, optional policy reference and optional advice. |

`CapabilityImplementation` carries an implementation ID and capability ID.
Multiple implementations may share a definition. `supports` returns true, false or the literal `unknown` for technical
compatibility, `applicability` expresses relevance including uncertainty, and
`assess` returns a promise of an AssessmentResult or a [behavioral envelope](../architecture/ASSESSMENT-ENGINE.md) containing the result and findings. Methods never enter a JSON
document. Selection, execution and policy evaluation remain outside these types.

## Identity

All IDs are opaque nonblank strings on the wire. Capability IDs use lowercase
dotted names such as `quality.lint`. TypeScript brands distinguish validated
IDs by entity. Validate unknown input against the relevant schema before
narrowing. Brands do not check runtime strings or grant trust.

| Identity | Uniqueness and lifetime |
|---|---|
| WorkspaceId | Stable logical workspace within the integration context |
| ProjectId, ModuleId | Stable within the parent workspace and project respectively |
| CapabilityId, ImplementationId | Stable within their respective catalogs across compatible revisions |
| PolicyId | Stable within the policy collection across versions |
| EvidenceId, FindingId | Unique within the referenced collection for its lifetime. Use finding codes for recurring classifications. |

Callers own uniqueness, link integrity and deterministic ordering. A timestamp
is metadata. Relative path syntax checks do not establish containment or resolve
symlinks. No IDs are generated and no locations are accessed.

## Evidence and interpretation

See the [assessment dimensions](CAPABILITY-SPECIFICATION.md) and
[executable examples](../../tests/contracts/assessment.test.ts).

- A healthy lint gate can reject a violation. Configured tests can remain unrun.
- GOV-001 separates a successful CI run from missing mandatory checks.
  A policy requiring blocking can remain unsatisfied despite human risk acceptance.
  When protection cannot be queried, required checks are unknown.
- An Angular check can be irrelevant to a Python project. An assessment error
  can leave both compliance and health unknown.
- File, configuration, static analysis, command, test, CI and external state
  observations require traceable, sufficient facts. Human confirmation and AI
  analysis are distinct advisory sources. Neither alone establishes enforcement.
  A type tag alone never proves that evidence is authoritative.

Use `violation` for a demonstrated breach, `missing-control` for proven absence,
`control-failure` for a malfunction, and `insufficient-evidence` for uncertainty.
Keep risks, improvements and assessment errors separate. A finding may have
no evidence IDs when reporting limitations. Explain the gap in limitations.
Severity is supplied explicitly.

Only metadata, parameters and payloads admit open JSON objects. Use minimal
allowlisted fields. Exclude source dumps, tokens, credentials, environment
variables and personal or sensitive information from all fields. Validate
extension semantics before consuming them. Structural checks cannot redact
secrets, ensure freshness, verify referenced facts, enforce calendar validity
beyond timestamp syntax or decide which conclusions follow from evidence.

## Wire format and evolution

A DomainDocument wraps one supported data value in `data` with
`schemaVersion` equal to the string `1`. Nested definitions share the version.
Use the corresponding local definition when a particular entity is expected.
The version describes the wire family. Capability and policy versions evolve
independently using numeric major.minor.patch releases.

Preserve meaning and stable identity across compatible changes. Review additions
against old readers, especially closed objects and exhaustive unions. New
optional fields can still break strict readers. Use a new major version for
incompatible shapes, meanings or required fields. There is no migration or
negotiation. Public policies carry no entitlement or commercial logic.

## Policy and planning extensions

The v1 schema adds local definitions without extending the closed DomainDocument
union. PolicyDefinition groups scoped Policy requirements under a PolicyReference.
PolicyEvaluation carries the derived decision and audit links. Gap identifies
an evaluation and reason. ChangeRecommendation links its originating gaps
and prerequisites. ChangePlan orders recommendations for a workspace and
policy. PlanningDocument wraps PlanningResult with schemaVersion "1".
Use the [planning API](../architecture/POLICY-PLANNING.md) for semantic validation
against the source audit. JSON Schema alone cannot prove provenance or ordering.

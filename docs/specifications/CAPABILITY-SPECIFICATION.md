# Capability specification
Capability definition (id, name, description, layer, category, version) is independent of implementation (id, capabilityId, supports, assess) and policy (capabilityId, requirement, expected assurance, parameters). Policy requirement: required/recommended/optional/disabled. Public interfaces explicitly typed; no any. Registry resolves compatible implementations and preserves provenance; ambiguous resolution must be explicit.

## Assessment dimensions
- Applicability: applicable / not-applicable / unknown.
- Availability: present / missing / unknown.
- Assurance: none / configured / verified / enforced / unknown. Enforced requires evidence of actual mandatory blocking, not mere workflow presence.
- Control health: healthy / degraded / failed / unknown.
- Execution: pass / fail / skipped / error / not-run.
- Policy compliance: compliant / noncompliant / unknown / not-applicable.
- Assessment completion: completed / partial / not-assessed / error.

A functioning gate that rejects a violation is healthy, execution fail, project noncompliant. A broken gate is a control failure, not proof of a project violation. No execution in passive mode; imported historical evidence must carry provenance and freshness. Unknown is not pass. Not applicable requires justification.

Evidence: id, capabilityId, scope, type, source, description, collectedAt, payload (typed or unknown validated at boundary), limitations. Types: file, configuration, static analysis, command execution, test result, CI configuration, external state, human confirmation, AI analysis. Last two do not independently prove enforcement. Findings reference evidence IDs, policy and scope; recommendations reference findings and explain priority. No global score. Report schema versioned, deterministic ordering, no secret payloads.

The [v1 domain contracts](DOMAIN-CONTRACTS.md) use these literal values. AssessmentStatus represents completion. Assurance none records a demonstrated lack of assurance, while unknown records insufficient information. Policy targets exclude unknown.

The [M4 catalog](../architecture/PASSIVE-ASSESSMENT.md) maps these dimensions
to concrete evidence. See the [official registrations](../../packages/assessment/src/catalog.ts).

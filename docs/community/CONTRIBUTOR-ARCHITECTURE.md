# Following a request

Read [architecture](../architecture/ARCHITECTURE.md), [domain contracts](../specifications/DOMAIN-CONTRACTS.md) and the [executable import rules](../../scripts/boundaries.mts). Each name below is a directory under packages.

1. cli parses the invocation and composes application and reporting. application orchestrates discovery and assessment. Keep presentation out of use cases.
2. discovery uses infrastructure for bounded filesystem and format handling. adapter-repository supplies common observations. adapter-javascript, adapter-typescript and adapter-angular interpret technology evidence. Never move filesystem reads into an adapter.
3. assessment composes providers in [catalog.ts](../../packages/assessment/src/catalog.ts), validates data against trusted schemas and connects Community policy and descriptive planning. core resolves implementations and evaluates evidence. Its only workspace dependency is contracts. contracts publishes explicit types without runtime dependencies.
4. reporting presents results and validates JSON. It may use application types but must never run assessment. cli owns exit behavior and streams. Follow a finding through [policy and planning](../architecture/POLICY-PLANNING.md) to its recommendation.

Fix a rendering bug in reporting and test it in tests/m6. An Angular import or node:fs in core would break the dependency direction. Add an approved implementation by composing a check with the existing engine. Never subclass a framework-specific engine or load plugins from target files.

## Coding rules

Keep strict TypeScript, explicit public types and return types, narrow unknown after runtime validation, preserve readonly contracts, expose only intended exports, use stable ordering and report errors explicitly. No speculative abstractions, dead paths, cyclic imports, unjustified any, assertions hiding mismatches, arbitrary lint disables or ts-ignore. Negative compile fixtures in tests/contracts/contracts.types.ts and tests/core/core.types.ts deliberately use documented ts-expect-error to prove invalid calls fail.

The proposed setup design separates observation, proposed intent, exact authorization, application and verification. Change planning and safe application describe future responsibilities. No new command, writer, dynamic provider, privileged service or M10 work belongs in a community preparation PR.

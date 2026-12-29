# Technical architecture
TypeScript, Node LTS, pnpm workspaces, Commander.js, JSON Schema + AJV, Vitest, ESLint/typescript-eslint, tsc build, GitHub Actions, npm distribution, filesystem. Select compatible pinned versions during M0 and record rationale. No NestJS, Redis, DB or Docker requirement.

Proposed packages: contracts, core, infrastructure, reporting, adapter-javascript, adapter-typescript, adapter-angular; apps/cli. Create only packages needed by current milestone. policies/community, schemas, tests/fixtures, integration, acceptance, enforcement. Core depends on contracts only; adapters use contracts and injected ports; CLI wires implementations. Protect boundaries with executable checks, not just instructions.

Passive reader: bounded traversal, no symlink escapes, no execution/import of project code or executable config, no network, no writes to target. Parse declarative files and source as data. Unknown extends/plugins or unsupported syntax must reduce confidence. Never expose secrets in reports. Future active mode needs explicit authorization and isolation (the compilation check of ADR-030 is approved without isolation); not implemented in v0.1.

Candidate config engineering-foundation.json with schemaVersion, official profile, assessment mode and reporting options. No custom policy authoring in Community official tooling. CLI: detect, audit, plan; --format json and --layer selection for audit. Proposed exit contract: 0 completed (including findings), 1 operational failure, 2 invalid invocation; future enforcement exit semantics separate. Document and test before release.

## M1 contract boundary

[Domain contracts](../specifications/DOMAIN-CONTRACTS.md) use a single JSON Schema
Draft 2020-12 document with local definitions. Generated data types stay private
behind readonly exports. Behavior is handwritten separately. AJV 8.20.0 and
json-schema-to-typescript 15.0.4 are MIT-licensed root development tools.
The generation script checks the CommonJS entry at runtime because the transitive
parser declarations conflict with exactOptionalPropertyTypes. Generated sources
and consumers undergo strict compilation. No compiler options were relaxed.
Runtime validation is exercised in tests only. Production consumers must validate
untrusted data before relying on types.

## M2 assessment

The [assessment engine](ASSESSMENT-ENGINE.md) in @eft/core consumes the public
contract entry. Composition supplies mandatory runtime validators. The M2
test composition uses strict AJV outside the packages. Discovery and policy
evaluation remain separate milestones.

## M4 composition

The [passive assessment library](PASSIVE-ASSESSMENT.md) composes the discovery
inventory, trusted validators and adapters outside Core. The package allowlist
in scripts/boundaries.mts covers imports and manifest dependencies. Adapters can
consume the repository view and observer port without gaining filesystem access.
The source checker inspects relative import cycles. Cross-package imports follow
an acyclic allowlist. This check is lexical and does not sandbox JavaScript.

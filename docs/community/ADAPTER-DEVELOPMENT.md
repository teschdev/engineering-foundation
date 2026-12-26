# Worked example · TypeScript strictness

**External contributions remain closed.** Wait for a separate Product Owner opening decision and public announcement before submitting issues or pull requests. This guidance describes the proposed process.

A capability names an engineering property. An implementation observes it. An adapter groups technology-specific knowledge. Policy decides what assurance to expect. Start with the [16-row reference](../architecture/PASSIVE-ASSESSMENT.md), then trace one property.

1. Find quality.type-safety in [catalog.ts](../../packages/assessment/src/catalog.ts). Its technology signal is typescript. Missing or ambiguous context can limit resolution. Do not turn insufficient evidence into non-applicability.
2. Follow strictness in [options.ts](../../packages/adapter-typescript/src/options.ts) and resolution in [config.ts](../../packages/adapter-typescript/src/config.ts). The existing composition supplies configuration paths, including Angular context. Use the inventory and supplied observer. Never call a project compiler, execute a config, install dependencies, read arbitrary files or bypass resource limits.
3. Compare inherited strict settings with explicit overrides and prerequisites such as strictNullChecks for strictPropertyInitialization. Preserve configuration origin, scope, reasons and incomplete resolution. Distinguish a verified false flag from unavailable evidence. This does not prove a build ran or a merge was blocked.
4. Keep validation and engine selection in assessment and core. Reuse the versioned evidence, IDs and limitations. Exercise applicable, absent, ambiguous, malformed, inherited and budget-limited cases in [quality tests](../../tests/m4/quality.test.ts) and [integration](../../tests/m4/integration.test.ts). Check the exact properties and limits in the reference before changing support claims.

For a new capability justify a semantic gap beyond existing IDs, applicability, implementations, evidence, maximum assurance, unsupported cases, compatibility, risks, contract and policy impact, positive and negative tests. Use the [proposal process](../../GOVERNANCE.md). A new tool may implement an existing capability. See [ecosystem proposals](ECOSYSTEMS.md) for new languages and frameworks. Obtain the required scope decision before implementation. Dynamic plugin loading remains outside scope.

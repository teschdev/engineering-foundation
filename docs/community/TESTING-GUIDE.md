# Testing a contribution

Choose an externally observable invariant before touching code. For a bug, write a regression when technically feasible, record the old failure on the base with the test added, apply the fix, then show the expected case and nearby negative cases. Explain any inability to reproduce. Avoid restating the implementation in the expectation.

| Question | Where to exercise it |
|---|---|
| Does resolution preserve uncertainty? | Unit tests in tests/core, contract and serialization examples in tests/contracts |
| Does a bounded observation reach the right policy decision? | tests/discovery.test.ts, tests/m4 and tests/m5 integration |
| Are streams, status, scope and references consistent? | tests/m6 and installed end-to-end test:package |
| Can malformed data, symlinks or instructions change effects? | tests/m7, synthetic sentinels and before/after file digests |
| Can a rule still fail? | tests/enforcement.test.ts and tests/community.test.ts, plus a trusted base comparison |
| Is the artifact self-contained? | package:build, package:check and test:package outside the target |

Use small authorized or synthetic fixtures. Record source, compatible license, expected observation, scope and limits. No private snapshots, personal records, credentials, proprietary code, unjustified binaries or installed dependency trees. Keep executable-looking content inert. Never run fixture code in a passive operation.

For generated cases record generator, seed, bounds and minimal counterexample. For a targeted mutation alter one rule in an isolated copy, verify the intended test fails for the right reason, then restore and rerun the original. Compare removed tests by the faults their replacements catch. Review snapshot meaning and skip changes individually. No arbitrary coverage target substitutes for fault detection.

Follow [testing strategy](../testing/TESTING-STRATEGY.md) and the mutation and seed protocol above. For self-assessment use the same installed CLI and Community policy on clean base and candidate trees. Compare detect, audit and plan by scope, evidence, limitations and recommendations. Never change policy to improve the result. Record commands, versions, SHA, counts, warnings, omissions and limitations.

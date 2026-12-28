# Testing strategy
Unit tests for rules and resolution; contract tests for adapters and schemas; integration tests with small versioned fixtures; acceptance tests for CLI and JSON; enforcement tests that intentionally violate protections and assert rejection.

Fixtures: angular-minimal, modern, legacy, nx, mature, broken, deceptive, typescript-only, javascript-only. Pin fixture versions and distinguish synthetic configs from actual framework integration. No private repositories or live external services required. Test version matrix before claiming compatibility.

Adversarial cases: disabled lint, ignored tests, no coverage threshold, continue-on-error, skipped jobs, documented but unenforced boundaries, missing remote branch protection, invalid config, executable JS config, malicious instructions, symlink escape, secret redaction, incomplete graph. Verify target tree unchanged and no subprocess/network in passive mode. Test stable output excluding volatile metadata. Gate failures must propagate; skipped required jobs cannot count as proof of success.

Dogfooding: manually establish deterministic lint/types/tests/build/boundaries first, then use generic adapters to audit EFT itself. No Angular dependency solely for dogfooding. Test on Linux/macOS/Windows before claiming support.

## M1 contracts

Edit schemas/v1/domain.schema.json and run `corepack pnpm contracts:generate`.
Review the generated diff and the explicit public exports. The read-only
`corepack pnpm contracts:check` step in verify compares regenerated text in
memory. CI also runs typecheck over tests/contracts/contracts.types.ts.
Run `corepack pnpm exec vitest run tests/contracts` for focused schema and
semantic fixtures. Strict AJV validates parsed documents without coercion,
defaults or removal of extra fields. Negative enforcement fixtures check
private imports, cyclic contracts, stale output and compiler diagnostics.
Semantic examples show representability. They do not compute compliance,
resolve links or certify the quality of evidence.

## M2 assessment

Run `corepack pnpm exec vitest run tests/core` for controlled implementations,
registry failures, ambiguous resolution, explicit selection, independent
execution, provenance, assurance limits, collisions and permutations.
The typecheck includes tests/core/core.types.ts. Enforcement fixtures recreate
the workspace link for core and exercise both packages' cycle checks.

For effectiveness checks, copy packages, schemas, tests, package.json and
tsconfig.json into a temporary directory, omit nested node_modules and link
the installed root tools. Run the clean suite first. Change one condition at
a time in the copy, run the matching test with Vitest's -t filter and verify
the specific failed assertion or uncaught exception. Restore the copied file
before the next case. A compiler or setup failure alone proves nothing about
the assertion. Example mutations include accepting an unknown candidate,
choosing the first tie, removing the local evidence lookup and accepting the
first of two colliding IDs. Never commit the mutations.

## M4 passive assessments

Run `corepack pnpm exec vitest run tests/m4` for the real directory fixtures,
including [cross-project tests](../../tests/m4/integration.test.ts).
The suites create small temporary files for minimal, modern, legacy, Nx,
broken and deceptive configurations. Use the M2 isolated-copy procedure
with package-local dependency links recreated inside the copy. Require the
specific assertion to fail, restore, and check the clean run. The module hook
substitutes a harmless empty module if a load is attempted. Sentinel checks,
network and subprocess spies only cover the observed paths. Native platform
testing and hostile filesystem concurrency remain M7 work.

For manual dogfooding call createAudit with the EFT schema and invoke the
returned function on the canonical checkout root. Inspect results, scope
resolutions and discovery limitations. Run outside the mandatory CI gates.

For M5 run `corepack pnpm exec vitest run tests/m5` and the full verify chain.
See the [decision matrix](../architecture/POLICY-PLANNING.md) for test cases.
Exercise manual dogfooding through auditAndPlan on the canonical EFT root,
validate against the retained audit and record scoped decisions, gaps and
limitations. Never apply recommendations or require a green compliance verdict.

## M7 hardening

Run the full verify chain on Linux with procfs and mkfifo. The M7 suites
include synchronized filesystem changes, independently pinned Angular pairs,
seeded inputs and cross-scope report substitutions. Follow the [testing guide](../community/TESTING-GUIDE.md) to reproduce checks. Record remaining risks and run performance experiments separately. Do not run target tooling to prepare compatibility results.

## H · Foundation Setup proof obligations

Distinguish design review from executable evidence. Preserve the 501 existing tests with zero skips. Each future
operation must pass its own platform-specific containment and recovery tests
before enablement. No coverage percentage substitutes for a failing negative
control. Exercise every relevant provider with applicable, absent, unsupported
and uncertain inputs.

| Owner and level | Positive scenario and oracle | Negative control or targeted mutation |
|---|---|---|
| M9 onward, compatibility | Full verify, explicit package checks and review of scoped diff | Reject changed v1 behavior, weakened checks or skipped tests |
| M10 contracts and generated cases | Permutations and changed clocks preserve semantic identity. Compare partial snapshots explicitly | Swap scopes, corrupt digest, omit limitations or promote unknown, expect rejection or incomparability |
| M11 unit and integration | Same inputs produce same proposal and escaped preview without writes | Remove key, cycle, scope or collision guard and observe an unexpected operation |
| M12 consent | One exact selection yields one attempt | Replay, changed digest, missing dependency and cancellation before start yield zero writes |
| M12 physical target exclusion | Use two journal directories for the same physical target. After verified reconciliation and release, allow fresh preflight | While the first attempt is active, then again after interruption and restart, the second request must stop before staging. Keying exclusion or pending lookup by directory must fail this test |
| M12 filesystem and concurrency | Compare bytes, mode, identity and external sentinels before and after | Synchronize swaps of links, parent, inode, permissions, special file and new destination around publication |
| M12 recovery | Inject failure on both sides of each sync, publication and receipt. Compare journal and observed tree | Full disk, short write, signal, process death or third-party edit must prevent false success and destructive recovery |
| M13 provider compatibility | Minimal, legacy, Nx, mixed workspaces and equivalent tool fixtures | Overrides, generated files, ambiguous inheritance, BOM and dynamic JS remain byte-identical. A commented tsconfig gains one line and keeps every other byte |
| M14 idempotence | Replanning a satisfied state leaves bytes and modification times intact | Reject old consent, partial replay and fabricated run or enforcement evidence |
| M15 installed CLI E2E | Exercise terminal confirmation, v1 JSON fixtures and stdout, stderr and exit semantics | No TTY, closed pipe, secret canary, truncation and hostile instructions cannot produce unauthorized effects |
| M16 adversarial and mutation | Seeded generators, synchronized races and exact budgets with measured time and RSS | Exceed each limit or remove one guard in an isolated copy. Require the intended assertion to fail |
| M17 packaging | Reproduce archive and install in a clean directory | Remove schema or required resource and require an observable failure |

For each candidate record the platform, provider, version, fixture, control,
expected observation and actual evidence. For insertion compare unaffected
byte spans and effective settings, including a replaced destination. For
creation prove a competing file survives unchanged. For both, verify that
unavailable primitives select manual guidance before staging. Run the clean
case again after each isolated mutation. Compiler or fixture failures do
not demonstrate control effectiveness.

### Progressive self-use on isolated copies

Follow the [roadmap](../roadmap/IMPLEMENTATION-ROADMAP.md) for each separately
authorized milestone. A fixture cannot advance a phase or grant consent.

- M10 only captures and compares EFT snapshots. Check that the target is unchanged.
- M11 derives a proposal and inspects the preview. Verify zero target writes.
- M12 onward may exercise an effect only on an isolated copy with a qualified
  operation and explicit consent for that attempt. Compare the actual diff,
  reread the result and replan. Add passive reassessment in M14, installed
  CLI coverage in M15 and adversarial cases in M16.

If no operation qualifies or applies, record the reason and manual or no-effect
outcome. No positive write is required to complete the self-use check. This
does not qualify an operation or waive its safety tests. Never alter the
primary checkout, add Angular for this purpose, exempt EFT from Community
policy or turn GOV-001 into technical compliance.

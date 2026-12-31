# Implementation roadmap
Only M0 authorized by bootstrap. Each milestone requires human acceptance before next.

| Milestone | Deliverable | Gate |
|---|---|---|
| M0 | Repository foundation, toolchain, CI, boundaries, tests | Actual checks pass and negative enforcement tests reject violations |
| M1 | Domain contracts and schemas | Framework-independent contract tests |
| M2 | Registry and assessment engine | Fake adapter integration, unknown/error semantics |
| M3 | Discovery | Workspace/version detection fixtures |
| M4 | 16 capabilities incrementally | Positive/negative/unknown evidence tests per capability |
| M5 | Community policy and recommendations | Traceability and no unsupported claims |
| M6 | CLI and reporting | detect/audit/plan acceptance, JSON schema, non-mutation |
| M7 | Hardening | Adversarial fixtures, portability, security |
| M8 | Release candidate | npm package smoke test, external validation, licensing review |

Future conceptual releases: v0.2 setup/apply; v0.3 baseline and enforcement; v0.4 agent integration; v0.5 commercial customization; v0.6 ecosystem expansion; later Python/.NET/Java and governance. No commitment to dates.

At each gate report changed files, commands, actual exit codes, test results, limitations and pending decisions. Do not advance automatically.

## A · Foundation Setup roadmap

The [M9 decisions](../adr/DECISION-REGISTER.md) refine the historical release
outline above. v0.2 needs an observation snapshot to anchor a change proposal.
v0.3 retains continuous comparisons, debt ratchets, mandatory gates and enforcement.
Only M9 documentation is authorized. Each subsequent row requires a new owner
decision after acceptance of its prerequisites. Complexity reflects technical
uncertainty and the cost of failure, without a schedule commitment.

| Milestone | Depends on | Scope and complexity | Exit evidence |
|---|---|---|---|
| M9 Foundation Setup Architecture | M8 | High. Specify boundaries and examples only | Matrices A–J reviewed, decisions recorded, design review record complete |
| M10 Baseline Engine | M9 | Medium. Local capture, export and comparison | Stable identities, partial inputs, corrupt artifacts and incompatible scopes tested |
| M11 Change Planning Engine | M10 | High. Read-only derivation and preview | Reproducible proposals, negative reads, conflicts and no target effects in fixtures |
| M12 Safe Apply Engine | M11 | Very high. Qualify filesystem primitives first, then authorization, journal, executor and immediate checks on copies | Per-operation containment, interruption and recovery proofs. Disable unsupported operations and bring infeasibility back to the owner |
| M13 Angular Foundation Setup | M11, qualified M12 | High. Official providers, no migrations | Positive, negative and uncertain cases by project and version for Angular setup providers |
| M14 Setup Verification | M10, M12, M13 | Medium. Passive comparison with the baseline | Separate byte, effective state and assessment outcomes even after partial effects |
| M15 CLI and Setup Experience | M10–14 | Medium. Local journeys and structured output | Installed interactive and noninteractive tests, v1 compatibility, no CI writes |
| M16 Hardening and Dogfooding | M15 | High. Adversarial tests, budgets, isolated self-use | Mutation evidence, measured limits and explicit residual risk decisions |
| M17 Release Candidate | M16 | High. Private candidate only | Reproducible archive, isolated installation, component and license review |
| M17A Compilation Check | M17 | High. Runs the project's Angular build in a sandbox, with consent (ADR-030) | Hostile, failing and hanging builds tested, limits stated, trials on public projects |
| M17B Before a release | M17A | High. Several applications in `setup check`, memory and process limits for the build where the system allows, other Ubuntu versions and kernels | Those tested, limits not available stated, bubblewrap installation exercised, versions and kernels tried recorded, power loss simulated in a virtual machine or recorded as not tried, a new private 0.3.0 candidate |
| M18 Newer versions | M17B | High. Angular 22 and TypeScript 6 assessed and changed, with their new defaults. TypeScript 7 and other ecosystems stay out | Trials on copies of real projects, a real build in `setup check`, and a CI job that fails when a release EFT does not cover appears |

The Product Owner asked for rules that fail instead of advice alone, and on 31 December 2026 accepted the
order below. Each milestone still needs its own plan and authorization. EFT requires the tools to be
installed and recommends rules, and whoever answers for the application accepts each one or not. What
exists is recorded and only improves. An exception needs a written reason, for a reviewer to accept. EFT
writes in a repository with uncommitted changes too, and shows its own differences. What has no
deterministic check is reported as not verifiable. Angular and TypeScript come first. Packages are installed
only after a yes and without install scripts, a change to ADR-029 that M19 records. Since M20A EFT writes
with or without Git; before it, only in a directory marked as a disposable copy.

| Milestone | Depends on | Scope | Exit evidence |
|---|---|---|---|
| M19 Writing design | M18 | Creating and changing files and installing packages, with review and undo, the disposable-copy rule and configuration shared between applications | Design review and decisions recorded |
| M20 Writer | M19 | The design built | Interruption and recovery proofs, as in M12 |
| M21 Governance protection | M20 | A CI check against loosening lint, TypeScript, CI, coverage, tests or the recorded baseline, and against an exception with no reason. The checks also run before the code leaves the machine, in pre-commit and pre-push hooks, offered and accepted like any rule. CI stays, since a hook can be skipped | Each loosening, made on purpose, fails, and a failing check stops the commit or the push |
| M22 Lint and quality | M21 | Static analysis, type safety, formatting, complexity, size, duplication, unused code and template accessibility, with a ratchet | More violations fail, fewer lower the limit |
| M23 Architecture rules | M21 | Module boundaries, cycles, dependency direction, encapsulation and side effects, from the layers the project declares | A new import across a limit fails |
| M24 Tests and verification | M21 | Unit tests and a coverage floor in CI, reproducible build, smoke test, pinned versions, required checks | A broken test or less coverage fails |
| M25 Security and dependencies | M21 | Secrets, vulnerabilities, licenses and unsafe patterns | A planted secret or forbidden dependency fails |
| M26 Text and rules | M22 | Project documents, and guidance for agents that nothing checks, with the check where one exists | A fixed catalogue with the same answer every time |
| M27 Maturity level | M22–M25 | A level from evidence, with what is missing | The same project gives the same level |
| M28 Budgets | M24 | Bundle size and performance | Exceeding a budget fails |

Integration, contract and end-to-end tests, preview environments, deployment verification and rollback have
no milestone yet. EFT asks for evidence of them before trying to set them up.

Use representative Angular examples during design and synthetic inputs in M11–12
so the writer can be evaluated independently of a framework. M12 must detect an
incorrect write immediately, even before the M14 assessment exists. Apply the
containment, authorization and recovery checks at each milestone.

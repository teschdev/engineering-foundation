# Decision register

Accepted conceptual decisions; implementation details remain subject to evidence.

- ADR-001: Deterministic core, optional advisory AI — Accepted.
- ADR-002: Hybrid architecture discovery/reference — Accepted.
- ADR-003: Capability/implementation/policy separation — Accepted.
- ADR-004: Multidimensional assessment — Accepted.
- ADR-005: Plugin-ready, not plugin-first — Accepted.
- ADR-006: Freemium — Accepted.
- ADR-007: Advanced official customization commercial — Accepted.
- ADR-008: Core independent of entitlements — Accepted.
- ADR-009: Commercial-ready, not commercial-first — Accepted.
- ADR-010: BYOK optional AI — Accepted.
- ADR-011: Open Core — Accepted.
- ADR-012: Separate public/private repositories — Accepted.
- ADR-013: MPL-2.0 public core — Accepted.
- ADR-014: TypeScript and Node.js — Accepted.
- ADR-015: pnpm workspaces — Accepted.
- ADR-016: JSON Schema and AJV — Accepted.
- ADR-017: Passive default — Accepted.
- ADR-018: Local persistence — Accepted.
- ADR-019: Angular first — Accepted.
- ADR-020: Initially private repository — Accepted.
- ADR-021: Dogfooding and enforcement tests — Accepted.
- ADR-022: Multi-project and multi-technology model — Accepted.

Pending: exact dependency versions, Angular proven matrix, npm name availability, legal publication review, commercial prices. Refinements proposed in capability spec (health vs compliance) and CLI exit semantics must be reviewed before M1/M6 respectively.

## J · Foundation Setup decisions

The Product Owner approved the M9 design on 2026-12-15. The decisions below
govern the [roadmap](../roadmap/IMPLEMENTATION-ROADMAP.md). Implementation and
platform qualification remain separate gates. Earlier version and CLI questions
have partial answers in [development prerequisites](../community/DEVELOPMENT-GUIDE.md), [v1 contracts](../specifications/DOMAIN-CONTRACTS.md)
and [CLI behavior](../architecture/CLI.md). Keep historical records intact.

| Decision and context | Alternatives and accepted direction | Consequence and residual risk | Related decisions |
|---|---|---|---|
| ADR-023 (J1) Passive and active paths | Keep descriptive plan. Prefer a separate setup namespace and internal consent over extending plan or a global apply | Preserves compatibility at the cost of another explicit journey | ADR-001, 003, 017 |
| ADR-024 (J2) Local observation and D5 | Capture a v0.2 snapshot with explicit external export instead of deferring all baseline work or versioning .eft | Supports comparisons. Operator owns retention and sensitive data. Local configuration remains deferred | ADR-004, 018, 022 |
| ADR-025 (J3) Closed contracts | Choose independent versioned envelopes over extending or replacing v1 unions | Protects old readers. Requires semantic reference validation and explicit migration | ADR-003, 016 |
| ADR-026 (J4) Official preparation | Resolve providers per phase and qualify restricted insertion and creation instead of whole templates or arbitrary callbacks | Preserves existing projects. Automation depends on version and format evidence | ADR-002, 003, 005, 019, 022 |
| ADR-027 (J5) Scope of consent | Prefer an exact single-session plan or rederived subset over reusable approvals | Prevents implicit expansion and replay. No unattended CI apply | ADR-017, 018 |
| ADR-028 (J6) Publication and recovery | Require qualified per-file publication, durable journal and conditional manual recovery over direct writes or assumed transactions | Limits damage but requires private storage. Some changes may be infeasible in the current runtime | ADR-014, 017, 018, 021 |
| ADR-029 (J7) Installation and active verification | Choose configuration guidance and manual installation (A) with automation deferred (D). Reject manifest-only editing (B) and isolated installation (C) for v0.2 | Avoids stale lockfiles, network, lifecycle scripts and transitive execution. Setup may need human work and tool results stay unknown | ADR-014, 015, 017 |
| ADR-030 Compilation check (risk 12) | Choose running the project's Angular build inside a sandbox (bubblewrap), with consent, over running it without isolation (rejected: it reaches the person's files and the EFT record), only warning (checks nothing) or type-checking with EFT's TypeScript (misses templates) | EFT executes project code for the first time, only inside the sandbox, and gains a system dependency it installs only after a yes. See [the security model](../architecture/SECURITY-MODEL.md#compilation-check) | ADR-017, 021, 027, 029 |
| ADR-031 Replacing a written `false` (M18) | Choose proposing to replace a written `false` of `strict` or `strictTemplates` by `true`, from TypeScript 6 and Angular 22 only, over assessing without changing anything on these releases | The closed vocabulary gains one replacement of one word. It may undo a choice made on purpose, so it is only proposed: consent, a disposable copy, restore and `setup check` apply as to an insertion | ADR-017, 021, 030 |
| ADR-032 (M19) Writing in the real repository | Choose writing the project as it is, with or without Git or uncommitted changes, never running Git (the Git repository first required was dropped by the PO during M20A), over a marked disposable copy only or a branch EFT creates. Linux first | Real use. A person's work is in reach: compare before write, record outside the project and undo that never overwrites edits. Supersedes the disposable-copy rule for the M20 writer only | ADR-017, 018, 028 |
| ADR-033 (M19) Installation | Choose installing development packages with npm after two consents, resolved apart from the project and installed offline in a sandbox, with scripts and Git off, over manual installation (ADR-029) | Network, third-party code and a lockfile change. Refused for pnpm, Yarn, Git dependencies, linked or patched trees and where no sandbox starts. Supersedes ADR-029 for the M20 writer only | ADR-015, 027, 029, 030 |
| ADR-034 (M19) Creating and editing files | Choose a closed list of operations, with rules in files EFT creates and one loading line in the project's, over rewriting configuration | Unrecognized layouts stay with a person | ADR-017, 028, 031 |
| ADR-035 (M19) Shared configuration | Choose changing a shared file when every project using it is known and built, over always leaving it to a person | One consent affects several applications, which the preview names | ADR-027, 030 |

The Product Owner approved ADR-030 on 2026-12-30. `setup check` implements it, experimentally, running the
production build without downloading fonts: in trials on 2026-12-30 two public projects needed the network for them. The same day, with Ubuntu 24.04 found not to let bubblewrap start, the Product Owner kept bubblewrap
and had the choice and its cost [documented](../architecture/SECURITY-MODEL.md#why-bubblewrap-and-what-was-not-chosen). For this check alone it lifts
the deferral of active verification in ADR-029.

The Product Owner approved ADR-031 on 2026-12-31.

J8 confirms the existing Open Core direction in the Community safety commitments below.
Edition-dependent safety would weaken Community guarantees. Retain all
controls in Community and budget their maintenance there. ADR-006 through
ADR-013 and ADR-020 remain unchanged.

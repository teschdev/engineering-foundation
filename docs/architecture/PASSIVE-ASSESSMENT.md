# M4 passive assessment

The private workspace entry [@eft/assessment](../../packages/assessment/src/index.ts)
accepts an EFT-owned schema object and an optional trusted clock. A caller with
the workspace package linked can use the following TypeScript expression.

```ts
import { createAudit } from '@eft/assessment'

const audit = createAudit(trustedEftV1Schema)
const { workspace, limitations, run } = await audit(canonicalRoot)
```

The caller supplies the checked-in schemas/v1/domain.schema.json from EFT.
Never accept a schema, executable check, clock or protection observation from
the directory under inspection. Run within trusted EFT tooling. This private
workspace does not yet provide a distributable runtime or CLI.

Discovery and assessment use one bounded inventory. The discover entry and the
audit share the identify function. Without a workspace, inspect limitations.
The audit refuses more than 128 projects. The workspace scope covers shared
metadata and the tree. Project views exclude nested projects from source
ownership. Direct project build targets and relative inheritance can point to
shared configurations within the inventory. Root package scripts and workflow
checks are not automatically attributed to child projects.

Strict AJV 8.20.0 guards validate workspace and M2 inputs and outputs. Each
catalog entry provides a definition at 0.1.0 and one implementation named
`<adapter>.<capability-id>`. The adapter names below are javascript (JS),
typescript (TS), angular (NG) and repository (R). The observer converts facts
into M1 evidence inside an M2 execution. Only the engine selects and consolidates
implementations. An optional second argument replaces the catalog for trusted
tests. The engine still rejects duplicate definitions. No global registration or
dynamic plugin loading occurs. AssessmentRun is an in-memory object outside
DomainDocument. Use the v1 envelope only for supported entities.

## Observable properties

W denotes workspace, P denotes project. The first four rows are code and
architecture, the next five lint, types and tests, the next four verification,
and the last three text and instructions. Maxima apply to the scoped property
in the evidence. A negative value can be verified. Inspect payloads and
limitations before drawing conclusions.

| Capability | Adapter | Scope | Evidence and limits | Maximum |
|---|---|---|---|---|
| architecture.circular-dependencies | TS | W/P | JS/TS source edges and cyclic component witnesses. Incomplete resolution leaves absence unknown. | verified |
| architecture.module-boundaries | TS | W/P | Literal legacy no-restricted-imports matches. Nx and Dependency Cruiser indicators remain unresolved. | verified for a match |
| architecture.structural-consistency | R | W/P | Repeated file roles, sourceRoot and observed source layout. No inferred obligation. | configured |
| angular.compatibility | NG | W/P | Core and exact same-origin version pairs from the [offline matrix](../specifications/ANGULAR-ADAPTER.md#offline-matrix-1). | verified |
| quality.lint | JS | W/P | ESLint declarations, scripts and visible rule severities. Overrides and plugins remain partial. | configured |
| quality.type-safety | TS | W/P | Strict group, individual overrides, references and origins for TypeScript configs. | verified |
| angular.template-type-safety | NG | W/P | Explicit template flags and inherited values, including identified target configs. | verified |
| quality.unit-tests | JS | W/P | Runner declarations, scripts, test file names and skip syntax. Actual selection remains unknown. | configured |
| quality.test-coverage | JS | W/P | Jest and Vitest settings, thresholds and existing summary metrics. No freshness inference. | configured |
| verification.build | JS | W/P | Script prefixes, Angular builders and Nx executors. No success inference. | configured |
| verification.ci | R | W | GitHub Actions triggers, jobs, steps, conditions and suppression. No expression evaluator. | configured |
| verification.security | R | W/P | Audit and scanner declarations and report presence. No safety verdict. | configured |
| verification.required-checks | R | W | Local checks and optional historical branch observation. Current obligation remains unknown. | unknown |
| documentation.architecture | R | W/P | Architecture files, ADRs, diagram names, headings and simple Markdown links. | configured |
| documentation.agent-instructions | R | W/P | AGENTS, CLAUDE, Copilot and Cursor paths, ancestor and link observations. | configured |
| documentation.engineering-rules | R | W/P | Guidance files and recognized headings. No subjective quality judgment. | configured |

Angular and strictness require corresponding technology signals. An ambiguous
context can prevent resolution. Repository checks rely on repository evidence.
See [M2](ASSESSMENT-ENGINE.md) for non-applicability, conflicts and diagnostics.
No check executes a project control. Execution remains not-run, control health
and policy compliance remain unknown. A gap can make status partial and
prevents verified claims. A missing signal alone does not prove absence.
Configuration can remain observable when effectiveness is unknown. Historical
branch facts are optional third-argument data from the trusted caller, tied to
the root, main, revision and time. The caller owns authenticity. An earlier
unprotected branch and a successful historical check can coexist. No live
branch query or certification occurs.

## Reading exercise: missing evidence is not failure

Work through one existing fixture by inspection:
`tests/m4/verification.test.ts`, "required check cannot be invented from
workflow, CODEOWNERS or local data". The synthetic tree contains a workflow
file, a `CODEOWNERS` file and a local `security-report.json` claiming the
branch is protected.

| Question | Answer from the fixture |
|---|---|
| What evidence is present? | `.github/workflows` (`local-check-declarations`), `.github/workflows/ci.yml` (`workflow`) and `CODEOWNERS` (`procedural-document`) only. `security-report.json` is in the tree but is not evidence for `verification.required-checks`; only `verification.security` reads it. |
| What does the assessment conclude? | `availability: unknown`, `assurance: unknown`. |
| Which limitation is recorded? | `remote-obligation-unknown`. |
| What must you not conclude? | That required checks are absent, failing, or satisfied. |

The current obligation lives in remote branch settings, which passive local
inspection cannot observe. `unknown` therefore means "not observable here",
not "the control failed" and not "the control is missing". Only a trusted
historical branch observation can add external-state evidence, and even then
the assessment's `policyCompliance` field and the default plan stay unknown.
That limit does not cover every policy evaluation: with a matching
`ProtectionSnapshot` showing an unprotected branch with no required checks,
`createPolicyEvaluator` can report `noncompliant` for the retrospective
negative decision; see [POLICY-PLANNING.md](POLICY-PLANNING.md).

## Safety and coverage

The [M3 reader](PROJECT-DISCOVERY.md) requires a stable canonical Linux tree
and readable procfs. Fixed inventory patterns add sources, docs, settings and
workflows. The coverage directory permits a single named coverage-summary.json
probe. The 1 MiB file, 8 MiB total, 10,000 entries and depth 12 limits remain.
Symlinks and hard links are excluded. Installed probes blocked by pnpm links
may prevent version conclusions. Unsupported systems fail closed.

JSONC uses jsonc-parser 3.3.1 (MIT) with duplicate detection and depth 64.
Only angular.json and tsconfig*.json accept comments and trailing commas.
YAML 2.8.3 uses the core schema with no alias expansion. Local relative tsconfig
chains allow 16 active files and 64 visits. Up to 64 configurations per scope
are examined. References do not inherit options. Multiple bases require an
observed TypeScript 5 installation or lock and apply in order. Angular multiple
inheritance, package references and arbitrary base filenames stay unresolved.
See [TypeScript inheritance](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-0.html)
and [Angular compiler options](https://angular.dev/reference/configs/angular-compiler-options).
Version comparison uses semver 7.8.6 (ISC) and @types/semver 7.7.1 (MIT).

TypeScript 5.9.3 parses sources in memory. A single literal export or CommonJS
assignment can supply settings. Calls, imports and spreads are never evaluated.
The graph covers 1,024 files and 8,192 imports per scope, including reexports,
literal dynamic imports and explicit type-only edges. Value syntax does not
guarantee emitted runtime dependencies. Simple relative candidates and a single
unambiguous paths mapping without baseUrl are supported. No package resolver,
full Nx graph or recursive workspace glob. CI inspection stops at 256 jobs.
The evidence ceiling is 256 observations per execution. Paths, names and field
locations remain potentially sensitive metadata. Payloads omit raw scripts,
source bodies, arbitrary import strings and document instructions.

The implementation makes no guarantee against concurrent hostile directory
replacement, compromised filesystems or resource exhaustion inside parsers.
M5 owns policy evaluation and recommendations, M6 delivery via CLI and reports,
and M7 additional hardening and native portability tests.

## Project signals and strict option prerequisites

For Nx, a [recognized Angular executor](../../packages/adapter-angular/src/targets.ts)
in project.json supplies a local framework signal. The owning project can use
shared dependency declarations while retaining their manifest provenance.
Other Nx projects without a conclusive framework signal keep Angular applicability
unknown. No executor is loaded.

After resolving inheritance, explicit strictPropertyInitialization or
exactOptionalPropertyTypes set to true requires strictNullChecks, either set
directly or enabled through strict. If the prerequisite fails, the adapter
retains declared booleans with their sources, marks the result partial and
withholds effective options for that configuration. This covers those TS5052
conditions only. Other compiler diagnostics may still apply.
See [regression fixtures](../../tests/m4/review.test.ts).

When strict supplies the default for strictPropertyInitialization, disabling
strictNullChecks is valid and disables the initialization check (TS2564).
The effective value records whether both flags enable checking. The evidence
retains the origin of the group and, when available, the null-check setting.
This static observation does not establish a successful compilation.

## Contributor test index

Read each row with the implementation, scope and assurance limits above. Start with these M4 suites and check cross-provider behavior in [integration](../../tests/m4/integration.test.ts). See the [proposal guide](../community/ADAPTER-DEVELOPMENT.md).

| ID | Name | Layer | Test area |
|---|---|---|---|
| architecture.circular-dependencies | Circular Dependencies | 1 | [architecture](../../tests/m4/architecture.test.ts) |
| architecture.module-boundaries | Module Boundaries | 1 | [architecture](../../tests/m4/architecture.test.ts) |
| architecture.structural-consistency | Structural Consistency | 1 | [architecture](../../tests/m4/architecture.test.ts) |
| angular.compatibility | Angular Compatibility | 1 | [architecture](../../tests/m4/architecture.test.ts) |
| quality.lint | ESLint Configuration | 2 | [quality](../../tests/m4/quality.test.ts) |
| quality.type-safety | TypeScript Strictness | 2 | [quality](../../tests/m4/quality.test.ts) |
| angular.template-type-safety | Template Type Safety | 2 | [quality](../../tests/m4/quality.test.ts) |
| quality.unit-tests | Unit Testing | 2 | [quality](../../tests/m4/quality.test.ts) |
| quality.test-coverage | Test Coverage | 2 | [quality](../../tests/m4/quality.test.ts) |
| verification.build | Build Verification | 3 | [verification](../../tests/m4/verification.test.ts) |
| verification.ci | CI Integration | 3 | [verification](../../tests/m4/verification.test.ts) |
| verification.security | Security Verification | 3 | [verification](../../tests/m4/verification.test.ts) |
| verification.required-checks | Required Checks | 3 | [verification](../../tests/m4/verification.test.ts) |
| documentation.architecture | Architecture Documentation | 4 | [documents](../../tests/m4/documents.test.ts) |
| documentation.agent-instructions | Agent Instructions | 4 | [documents](../../tests/m4/documents.test.ts) |
| documentation.engineering-rules | Engineering Guidelines | 4 | [documents](../../tests/m4/documents.test.ts) |

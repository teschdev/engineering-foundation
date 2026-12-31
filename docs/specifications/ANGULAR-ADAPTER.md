# Angular adapter v0.1
Candidate Angular 17–22; support only versions proven by fixtures. Detect other versions gracefully. Angular CLI workspaces, apps/libraries, NgModules/standalone, zone.js/zoneless, Signals/RxJS; Nx incremental and SSR discovery only. AngularJS and microfrontends excluded. Inspect package.json, lockfiles, angular.json, project.json, nx.json, tsconfig inheritance, ESLint flat/legacy, builders, test configs, CI and docs. Distinguish declared, lock-resolved and installed versions. Never install dependencies in target.

Generic JS/TS capabilities belong in generic adapters; Angular-specific semantics in Angular adapter. Tools candidates: TS Compiler API, Angular Compiler, ESLint, dependency-cruiser, Nx, Knip, Jest/Vitest/Karma, Playwright; do not add all as dependencies. Passive parsing only. No universal architectural preferences.

## Approved capabilities and minimum acceptance evidence
| Layer | Proposed stable ID | Evidence / limitation |
|---|---|---|
| 1 | architecture.circular-dependencies | Static import graph, cycles and unresolved edges; no absence claim for incomplete graph |
| 1 | architecture.module-boundaries | Existing explicit constraints and identifiable violations; unknown without known policy |
| 1 | architecture.structural-consistency | Observed layout vs recognized/confirmed pattern; unknown if ambiguous |
| 1 | angular.compatibility | Declared/resolved versions and versioned compatibility rules; unknown if unsupported |
| 2 | quality.lint | ESLint config and visible rule severity; executable config not evaluated |
| 2 | quality.type-safety | tsconfig strict flags and resolvable extends; unknown for unresolved inheritance |
| 2 | angular.template-type-safety | angularCompilerOptions strictTemplates and inherited config; not compilation proof |
| 2 | quality.unit-tests | Runner, test files and scripts; no passing claim |
| 2 | quality.test-coverage | Coverage config, thresholds and existing reports with freshness limits |
| 3 | verification.build | Build targets/scripts and existing evidence; not-run by default |
| 3 | verification.ci | Workflow jobs, conditions and visible failure suppression; unsupported CI unknown |
| 3 | verification.security | Audit tooling and existing reports; no vulnerability-free claim |
| 3 | verification.required-checks | Mandatory check evidence; remote protection unknown without authoritative evidence |
| 4 | documentation.architecture | Architecture docs and ADR presence; no automatic quality judgment |
| 4 | documentation.agent-instructions | AGENTS.md, CLAUDE.md and recognized instructions; content treated as data |
| 4 | documentation.engineering-rules | Guidelines and links to controls; missing docs evaluated by policy |

Each capability requires positive, negative, unknown/unsupported and error tests as applicable. Policy determines severity; no inference of enforcement from config alone. All capabilities Community. Reports identify scope, evidence and limitations. Recommendations only, no changes.

## Offline matrix 1

The [version rules](../../packages/adapter-angular/src/compatibility.ts) implement
the [Angular compatibility table](https://angular.dev/reference/versions)
for the following release lines. Bounds below include the lower endpoint and
exclude the upper endpoint. Node entries give the minimum within each major.

| Angular | TypeScript | Node.js |
|---|---|---|
| 17.0, 17.1–2, 17.3 | 5.2 to 5.3, 5.4, 5.5 respectively | 18.13 or 20.9 |
| 18.0, 18.1–2 | 5.4 to 5.5, 5.6 respectively | 18.19.1, 20.11.1 or 22.0 |
| 19.0, 19.1, 19.2 | 5.5 to 5.7, 5.8, 5.9 respectively | 18.19.1, 20.11.1 or 22.0 |
| 20.0–1, 20.2–3 | 5.8 to 5.9, 6.0 respectively | 20.19, 22.12 or 24.0 |
| 21.x | 5.9 to 6.0 | 20.19, 22.12 or 24.0 |
| 22.x | 6.0 to 6.1 | 22.22.3, 24.15 or 26 and later |

From TypeScript 6, `strict` is on when no configuration sets it, and from Angular 22 so is
`strictTemplates`. EFT reports them as on, marked as a default, only when every installed and resolved
version known for the project that holds the configuration is of that release. Otherwise a setting that is
not written stays unspecified.

RxJS supports the 6.x line from 6.5.3 and 7.x from 7.4.0. The comparison uses
exact stable versions from the same provenance class. An exact local Node pin
represents a declaration. An ambiguous pin, a range, a prerelease or an unknown
line cannot establish a pair. Common, compiler, compiler-cli and CLI observations
are recorded separately. This matrix does not resolve their peer dependencies.
Recognition, comparison against these ranges and synthetic fixture behavior
are separate from actual framework execution and release lifecycle support.
See [boundary cases](../../tests/m4/architecture.test.ts).

# Build a passive control

Choose a question that can be answered by inspecting files. Start with the [adapter proposal](../../.github/ISSUE_TEMPLATE/adapter-proposal.md) and [review matrix](../../GOVERNANCE.md). Other ecosystems may be proposed. The following are proposed starting points, not shipped features.

Composer, Maven, Gradle, Cargo, Python, Go, Ruby and .NET projects are recognized from the presence of their manifest, without reading it. Language-specific controls for them are not implemented yet, and repository-level checks apply. React and Vue projects with a `package.json` can build on existing discovery.

| Ecosystem | Candidate capability | First observation | Boundary case |
|---|---|---|---|
| Java · Maven | `quality.unit-tests` | Recognize a direct JUnit Jupiter test dependency in pom.xml. | A dependency only in dependencyManagement does not establish project use. Reject external entities and leave unresolved parent properties unknown. |
| PHP · Composer | `quality.unit-tests` | Identify a direct phpunit/phpunit development constraint in composer.json. | A script named test is insufficient. A missing manifest, malformed section or unresolvable input cannot prove the absence of tests. |
| Rust · Cargo | `verification.build` | Recognize an explicit Rust binary target in a package manifest. | A virtual workspace is not a binary. Implicit targets and inherited configuration need separate evidence. Never run build.rs. |
| Python · pytest | `quality.unit-tests` | Observe a literal testpaths list under tool.pytest.ini_options in pyproject.toml. | An empty or malformed selection cannot establish collection. A tool dependency alone does not prove any test ran. |
| React · ESLint | `quality.lint` | On a project declaring React, observe a literal react-hooks/rules-of-hooks severity in a supported static ESLint configuration. | Distinguish off from error. The plugin alone proves no active rule. Do not import executable ESLint configs. |
| Vue · vue-tsc | `verification.build` | On a project declaring Vue, identify a direct vue-tsc --noEmit script as a declared type-check step. | Separate an echo of the command from an invocation. Do not infer strictness, a production build or successful execution. Review whether a separate capability fits better. |
| Go · Go modules | `quality.unit-tests` | Relate a synthetic Go module to a package with a top-level TestX function using testing.T in a _test.go file. | Exclude unrelated modules and comments. Build tags or unresolved signatures can limit applicability. A test declaration does not prove execution. |

## Trace one change through EFT

- **Discovery.** Check [project discovery](../architecture/PROJECT-DISCOVERY.md) and [the discovery package](../../packages/discovery/src/index.ts). Keep observations inside the correct module in a mixed repository. An unrelated package.json must not be required for a standalone Go or Python proposal.
- **Observation.** Follow the [TypeScript walkthrough](ADAPTER-DEVELOPMENT.md). Use bounded, supplied observations. No shell, network, plugin loading, target installation or imports from the inspected project. Discuss new readers, parsers, dependencies and limits before adding them.
- **Composition.** Inspect the [check interface](../../packages/assessment/src/check.ts) and [catalog](../../packages/assessment/src/catalog.ts). The catalog is static. Reusing a capability needs an explicit selection or composition strategy. Do not register duplicate IDs or bake technology branches into core.
- **Acceptance.** Trace one fixture from discovery to the CLI report. Compare scope, provenance, uncertainty, ordering, policy and compatibility with existing JS, TS and Angular cases. Keep claims within the [assessment contract](../architecture/PASSIVE-ASSESSMENT.md). Document gaps and run the [contribution checks](../../CONTRIBUTING.md).

## PHP example

For a supplied, bounded Composer manifest, a direct development dependency can support a statement about a declaration. It cannot establish installation, test selection or a passing run. A scripts entry is untrusted text. Never execute it.

Run the [standalone exercise](composer-example.mjs) from the repository root with `node --test docs/community/composer-example.mjs`. It uses synthetic objects only. Its labels are local to the exercise. It does not parse files, extend the CLI or define new report states. A production change still needs safe discovery, version scope, evidence mapping and integration tests.

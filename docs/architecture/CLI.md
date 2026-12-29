# Passive CLI and reporting v1

## Usage

`engineering-foundation <detect|audit|plan> [options] [directory]`. For `report` see the
[maturity report](../MATURITY-REPORT.md), and for `setup` see [safe apply](SAFE-APPLY.md).
No arguments, `--help` or a command followed by `--help` print usage.
Global `--version` reads the installed manifest. Neither operation inspects the target.
Options are long names, may occur once and take separated or equals values.
The first token must be the command except for global help and version.
Use `--` before a directory starting with a dash. Limit 64 arguments and
16 KiB UTF-8 including separators. Relative paths resolve from the original cwd.
Every supplied directory component must exist and be a directory, including
components before `..`. A symbolic component, missing segment or regular file
fails with exit 1 and EFT_INVALID_ROOT before discovery can return a workspace.
There is no parent search, cwd change, automatic EFT configuration, .env
loading or interactive input. Arguments override built-in defaults.

| Option | Commands | Default |
|---|---|---|
| `--format human` or `--format json` | all | human |
| `--no-color`, `--non-interactive` | all | no colors or prompts, including TTY |
| `--policy community` | audit, plan | eft.community@0.1.0 |
| `--layer 1` through `--layer 4` | audit | all four layers |
| `--project project:apps/shop` | audit | all scopes |
| `--capability quality.type-safety` | audit | all 16 checks |

Use the exact project ID from detect. Filters intersect. Invalid IDs or
incompatible layer and capability are usage errors. Layers in order are
code-architecture, lint-types-tests, verification and text-instructions.
Selection changes presentation only. Execution includes all scopes so that
Community requirements and workspace ownership stay intact. The inventory
remains context in JSON. Workspace controls never become project requirements.
A scope with no selected decisions can still have resolutions or diagnostics.
The full plan preserves M5 dependencies and identity. No gate is applied.

## Execution

The CLI supplies a trusted schema from its own package and translates
application errors into process status. Application calls discover alone for
detect, createAudit and createPolicyEvaluator for audit, or createAudit then
createPlanner.plan and validate for plan. A single inventory supports both
policy and planning. M5 validation recomputes derived facts from memory.
Reporting imports only application types. It projects the results once, checks
the schema, references and counts before and after serialization and emits
either text or JSON. The schema and rendering code do not evaluate compliance.

| Exit | Meaning |
|---|---|
| 0 | Valid output, including partial assessments, unknowns, violations or findings |
| 1 | Operational failure such as unsafe root, unsupported platform, invalid report, budget or output failure |
| 2 | Invalid use, duplicate or incompatible option, unknown selector or policy |
| 130 | Conventional shell status when terminated by SIGINT on supported systems |

An empty or unrecognized readable directory yields a detect report. Audit
and plan require a workspace and run. The producer and validator both reject completed status when any global
limitation other than `unrecognized-workspace` is present. This applies
even without a workspace or when an audit filter hides affected results.
A technology may be unrecognized or
inconclusive. A partial inventory can still be useful. Stdout contains only
the requested output with one final newline. Errors before writing leave
stdout empty and send an EFT diagnostic to stderr, including in JSON mode.
A broken stream can already have delivered bytes. Check exit status before
consuming output. For example, with the installed executable on PATH, run
from outside the target and redirect to a private file outside it.

```sh
result=$(mktemp)
if engineering-foundation audit --non-interactive --format json ./my-project >"$result"; then
  node -e 'const fs=require("node:fs"); console.log(JSON.parse(fs.readFileSync(process.argv[1])).result.summary)' "$result"
fi
```

## Reports

Human output groups observations by layer, capability and scope. All seven
assessment dimensions retain their original values. Community decisions are
separate. Partial assessment and partial presentation have distinct labels.
Counts use separate denominators for targets, executions, findings, decisions
and diagnostics. Unknown is insufficient evidence. Not-applicable stays
separate. No total implies certification. Short evidence, gap and recommendation
labels are local to one display. Each finding cites the evidence labels
linked by its own evidenceIds, even when another finding has the same code. Use JSON identities for processing.

[Report schema](../../schemas/v1/report.schema.json) version 1.0.0 references
[domain v1](../../schemas/v1/domain.schema.json). Register the domain schema by
its own ID with strict AJV 2020 before compiling the report. Generate types
with `corepack pnpm contracts:generate`. The closed discriminated union requires
schemaVersion, toolVersion, command, operationStatus, target, selection, result,
diagnostics and limitations. Policy is required for audit and plan only.
An example for a readable empty directory follows.

```json
{"schemaVersion":"1.0.0","toolVersion":"0.2.0","command":"detect","operationStatus":"completed","target":{"root":"."},"selection":{"execution":"full","presentation":"full"},"result":{"recognition":"unrecognized"},"diagnostics":[],"limitations":["unrecognized-workspace"]}
```

Detect includes a workspace only when recognized. Missing version knowledge
uses domain state unknown. Audit contains workspace, catalog, resolutions,
executions with scoped evidence and findings, summary and evaluations.
Plan retains the same observations and nests the intact PlanningDocument
under result.document, including evaluations, gaps and ordered recommendations.
Removing a linked evidence item, adding a score, sending version 2 or claiming
full presentation while filtering is invalid. Schema checks alone do not
prove referential integrity. The producer additionally checks links and totals.
Retain collectedAt and observedAt as provenance. Exclude volatile collection
times when comparing independent runs. No clock is used for ordering.
Incompatible changes require a new major schema and migration tests.
Closed readers require explicit negotiation even for new properties.

## Trust and distribution

Physical inspection inherits the [M3 limits](PROJECT-DISCOVERY.md) and
[M5 limits](POLICY-PLANNING.md). Use a stable Linux tree with readable procfs.
No native Windows or macOS validation. A symbolic root is rejected and
unsupported child names may limit results. No target code, installs, network,
writes or active verification. Raw payload text is omitted. Numeric and
boolean observations and historical check outcomes may appear. Unsafe control
characters, credential patterns and absolute paths can cause rejection.
Secret recognition is incomplete. Treat IDs, relative paths and names as
sensitive metadata. Protect redirected output. External instructions remain
data. The 80-level, eight-million-value, one-Mi-character string and 256 MiB
UTF-8 per-output bounds include a final newline in the byte limit. They do
not provide memory or CPU isolation.

The private tarball stages reachable tsc JavaScript, rewrites internal static
imports, bundles the pinned runtime graph with licenses and ships both schemas.
The CLI package version supplies artifact metadata. Build before using the
development wrapper. See the root README for installation and smoke tests.
The private 0.2.0 candidate is identified by source revision, Git tree and
archive SHA-256. Product version, schema IDs (`urn:eft:domain:v1` and
`urn:eft:report:v1`) and Community version are independent. Pin all three
when comparing reports. Future incompatible changes require explicit review.

`corepack pnpm package:build` prints the SHA-256 of the archive. `corepack pnpm test:package` compiles
and packs a second time, in other directories and under another umask, and fails unless the bytes are
equal. It then installs the archive offline in an empty directory, runs the passive commands and the
whole `setup` journey, and removes shipped resources to see the failure. The `setup` writing steps need
a Linux ext4 temporary directory and are skipped, saying so, elsewhere.

## Worked examples

Use the installed executable and paths from the [README](../../README.md).
These are selected observations from small independent inputs, not complete
report documents. In each case run `"$eft" audit --format json "$target"`.

| Input | How to read the result |
|---|---|
| JavaScript sample in the README | Twelve unknown decisions remain even with a recognized project |
| package.json declaring devDependency typescript 5.9.3, tsconfig.json with compilerOptions.strict true and index.ts exporting a constant | quality.type-safety has verified static assurance and executionOutcome not-run. The command did not invoke tsc |
| package.json declaring @angular/core 20.3.0 and typescript 5.9.3 under dependencies, angular.json with a single application at the root | The minimal metadata alone left all 16 policy decisions unknown. Check the [offline matrix](../specifications/ANGULAR-ADAPTER.md#offline-matrix-1) and the missing context |
| Root package.json with workspaces ["apps/*"] and named manifests in apps/api and apps/shop | Use the exact project:apps/shop ID from detect in the filtered command below |
| Empty package manifest object and truncated tsconfig.json | The unreadable-or-invalid limitation accompanies a partial audit. Obtain a complete declarative input before relying on its values |

```sh
"$eft" audit --project project:apps/shop --capability quality.lint --layer 2 "$target"
"$eft" plan --policy community --non-interactive --format=json "$target"
```

Read result.executions for scoped observations, result.evaluations for audit
decisions and result.document.data.plan.recommendations for plan actions.
Follow gapIds to gaps and evaluationId to the underlying decision. Investigation
requests more evidence. Verification calls for a separate check by the operator.
No recommendation authorizes the CLI to make changes.

## Troubleshooting

| Symptom | Action |
|---|---|
| Exit 2 | Check command help, argument count, selector IDs and filter intersections. Use -- before a path beginning with a dash |
| Missing root, file instead of directory, symbolic path component or missing component before .. | Supply an existing physical directory. Check each segment. Do not bypass the root checks |
| Unreadable directory | Check access with the authorized operator. Stop if the directory is outside the allowed scope |
| Unrecognized workspace | Use detect to inspect recognition. Point audit or plan at a supported workspace |
| EFT_UNSUPPORTED_PLATFORM | Use a supported Linux environment with readable procfs. Metadata commands can still work without physical inspection. No lexical fallback |
| Invalid or dynamic configuration, incomplete inheritance | Check encoding, duplicate keys, supported declarative syntax and referenced files. EFT will not run a config to recover missing values |
| Unknown installed version | Compare declared and resolved values. Linked or hard-linked dependency trees can prevent safe reads. Never infer installation from a lockfile |
| Inventory or document limits | Review the following inspection limits, including 10,000 entries, depth 12, 1 MiB per file and 8 MiB total. A narrower authorized root changes scope. Record that change |
| Invalid report or output budget exceeded | Discard output. Check diagnostics and report size. A filter limits presentation only. The 256 MiB cap includes the final LF |
| Broken pipe or interrupt | Check the consumer, available space and process status. Discard bytes and rerun to a private file. Synchronous work may delay cancellation |
| Missing binary, startup error, absent domain/report schema or runtime module | Compare archive digest, then reinstall the entire trusted tarball into a fresh directory. Do not copy schemas or modules from the target |

## Maturity report

`engineering-foundation report [directory]` runs the same passive audit and prints one page: each
layer with what was found, the files that show it, and what reading could not tell. A nested
folder with nothing found gets one line. The page stays within sixty lines in a monorepo too: each
project shows only what is known about it, and what does not fit is counted. Examples and fixtures
are not the project and are left out. A line
says `Has` or `Gap` only when the policy was evaluated, and `Found` when something is declared but
could not be judged. There is no score and no JSON form; `audit` keeps the full evidence.

The page also notes what reading can settle and the audit does not decide. `Broken`: a `lint`,
`test`, `build` or `typecheck` script calls a tool that is in no manifest and not in the npm or pnpm
lock file. `Not found`: no lint or test step in the GitHub workflows that run on push or pull
request (a push of tags alone does not count), or no coverage threshold in the places the line names. Nothing is noted in doubt: a step
that may hide a check (shell script, `make`, unknown action, reusable workflow), a configuration
that builds on another, or anything left unread. These notes are not part of `audit` or its JSON.

It ends with at most three next steps, each with why and how, taken only from broken scripts,
missing checks and policy gaps. See the [maturity report](../MATURITY-REPORT.md) for an example.

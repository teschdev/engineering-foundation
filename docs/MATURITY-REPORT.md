# Maturity report

`engineering-foundation report [directory]` answers, on one page, where a JavaScript or TypeScript
project stands on four layers and what to do next. It only reads files: nothing is installed or run,
and nothing in the project changes.

| Word | Meaning |
| --- | --- |
| `Has` | Declared and meets the Community policy. |
| `Gap` | Below the policy, or a dependency cycle. |
| `Broken` | Cannot work as declared. |
| `Found` | Declared, but reading could not judge it. |
| `Not found` | Searched only where the line says. It may exist elsewhere. |
| `Unknown` | Reading was not enough to tell. |

A word on a line is not proof that something runs. There is no score.

`Next steps` lists at most three, in this order: what cannot work, what protects a merge, types,
coverage, then the rest, documents last. An `Unknown` never becomes a step. The commands are suggestions to read
before running.

## Example

[`examples/maturity-report`](../examples/maturity-report) is a made-up project with a `lint` script
whose tool is not installed, a CI that only tests, and loose types. From the repository root:

```sh
corepack pnpm --silent cli report examples/maturity-report
```

```text
Engineering Foundation — maturity report
Read only, nothing was run. "Has" meets the policy on what is declared, not on what runs.
"Found" is declared but could not be judged. "Unknown" means reading was not enough.
"Broken" cannot work as declared. "Not found" was searched only where the line says.

price-api
1. Code and architecture
   Has       No circular dependencies (src/price.ts)
   Unknown   Module Boundaries, Structural Consistency
2. Lint, types and tests
   Broken    "lint" script calls eslint, which is not in package.json or the lock file (package.json)
   Gap       TypeScript Strictness (tsconfig.json)
   Has       Unit Testing (package.json)
   Not found coverage threshold (looked in: package.json)
3. Verification
   Has       CI Integration (.github/workflows/ci.yml)
   Not found lint step in CI (looked in: .github/workflows/ci.yml)
   Unknown   Build Verification, Security Verification, Required Checks
4. Documentation
   Not found README (looked in: the root, docs, .github)
   Not found architecture document (looked in: file and folder names, Markdown headings)
   Not found instructions for agents (looked in: AGENTS.md, CLAUDE.md, Copilot and Cursor files)
   Unknown   Engineering Guidelines

Next steps
1. Install eslint
   Why: the "lint" script calls eslint, which a clean install does not provide.
   How: npm install --save-dev eslint, configure it, then run npm run lint.
2. Run lint in CI
   Why: no workflow that runs on a push or a pull request does.
   How: once "npm run lint" passes on your machine, add a step that runs it in .github/workflows/ci.yml.
3. Turn on strict type checks
   Why: the compiler lets null and untyped values through.
   How: set strictNullChecks and noImplicitAny to true in tsconfig.json, then fix what it reports.
   (+4 more after these)

Details and evidence: engineering-foundation audit
```

## Documents

A README, an architecture document and instructions for agents are listed as `Not found` when no file
with such a name, and no Markdown heading about it, was seen. A document kept elsewhere, such as a
wiki, is not visible. A lint configuration whose rules cannot be judged is listed as `Found`.

## Limits

The report is deliberately careful: with a command it does not know, a configuration that builds on
another, or a file it could not read, it says nothing, so a real problem can go unmentioned. Only
GitHub workflows are read for CI, and checks required to merge are not visible from files.

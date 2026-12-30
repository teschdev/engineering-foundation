# See EFT in action

EFT reads a project without running it and reports what evidence exists for its engineering controls. The excerpts below come from real runs of revision `3a16b3a` on two synthetic projects. Lines marked `…` are omitted.

## Run it from source

These examples run from the source. You need Linux, Node 24.24.0 and Corepack.

```sh
git clone https://github.com/teschdev/engineering-foundation.git
cd engineering-foundation
corepack pnpm install --frozen-lockfile
corepack pnpm build
```

## A project with gaps

This project looks healthy at a glance. It has TypeScript, ESLint, a test script and a CI workflow.

```sh
demo=$(mktemp -d)
mkdir -p "$demo/src" "$demo/.github/workflows"
echo '{"name":"shop","scripts":{"test":"echo no tests","build":"tsc -p tsconfig.json"},"devDependencies":{"typescript":"5.9.3","eslint":"9.0.0"}}' > "$demo/package.json"
echo '{"compilerOptions":{"strict":false}}' > "$demo/tsconfig.json"
echo 'export const total = (a: number, b: number) => a + b' > "$demo/src/index.ts"
echo 'export default [{ rules: { "no-unused-vars": "error", "eqeqeq": "off" } }]' > "$demo/eslint.config.js"
printf 'on: pull_request\njobs:\n  check:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run build || true\n' > "$demo/.github/workflows/ci.yml"
corepack pnpm --silent cli audit "$demo"
```

The summary:

```text
  compliant: 3 / 16 decisions
  noncompliant: 1 / 16 decisions
  unknown: 10 / 16 decisions
  not-applicable: 2 / 16 decisions
```

**Type checking is configured, but strictness is off.**

```text
TypeScript Strictness [quality.type-safety]
  …
    Evidence E12: effective-compiler-option at tsconfig.json (compilerOptions.strict) {"value":false,"fromGroup":false}
  …
    Policy decision: noncompliant (configuration)
```

**The CI step cannot fail the job.**

```text
CI Integration [verification.ci]
  …
    Evidence E45: workflow-step at .github/workflows/ci.yml (jobs[0].steps[0]) {"suppressed":true}
    Finding: step-allows-failure [info] …
```

**A script named `test` is not proof of tests.**

```text
Unit Testing [quality.unit-tests]
  …
    Evidence E20: test-script at package.json (scripts.test) {"recognized":false}
    Limitations: indirect-test-script
    Policy decision: unknown (evidence)
```

## A PHP project, and where you come in

```sh
api=$(mktemp -d)
echo '{"require-dev":{"phpunit/phpunit":"^11"}}' > "$api/composer.json"
echo '# Architecture' > "$api/ARCHITECTURE.md"
corepack pnpm --silent cli audit "$api"
```

```text
  PHP (composer.json) declared unknown, resolved unknown, installed unknown
…
  compliant: 1 / 16 decisions
  noncompliant: 0 / 16 decisions
  unknown: 13 / 16 decisions
  not-applicable: 2 / 16 decisions
…
    Limitations: applicability-unknown, unsupported-ecosystem
```

EFT recognizes the project and does not guess. It does not read `composer.json` yet, so the PHPUnit dependency above goes unnoticed. Turning those `unknown` results into evidence, for PHP or any other language, is the work ahead. Start with [the manifest-reading proposal](https://github.com/teschdev/engineering-foundation/issues/23) or a [good first issue](https://github.com/teschdev/engineering-foundation/contribute).

## What to expect

- You get evidence with its file and location, and `unknown` where evidence is missing.
- You do not get a score, a certification or proof that tests or CI ran.
- The full report is long. Making it easier to read is a welcome contribution.

Read [CONTRIBUTING](../CONTRIBUTING.md) and [Privacy and reporting](../PRIVACY.md) before you start.

# From a clean checkout to a running CLI

Use a trusted [Git checkout](../../CONTRIBUTING.md) on Linux x86_64 with readable procfs, a writable private temporary directory, Git, tar, mkfifo, Node matching [.node-version](../../.node-version), npm and Corepack. The M9 environment used Git 2.43.0, Node 24.24.0, npm 11.21.3 and Corepack 0.37.0. [packageManager](../../package.json) selects pnpm 10.28.2. Use those files when versions move. Other native platforms and hardware minima are unqualified. No editor, AI, Docker, database or paid account is needed.

Use an approved registry or prefilled local store for first setup. Subsequent local work needs no hosted EFT service. Never install an unreviewed fork on a privileged machine. Run these commands at the EFT root. Only the synthetic directory is a consumer target.

```sh
git --version
node --version
npm --version
corepack --version
corepack pnpm --version
corepack pnpm install --frozen-lockfile
corepack pnpm build
sample=$(mktemp -d)
printf '%s\n' '{"name":"sample"}' > "$sample/package.json"
printf '%s\n' 'export const value = 1' > "$sample/index.js"
corepack pnpm --silent cli detect "$sample"
corepack pnpm --silent cli audit --format=json "$sample"
corepack pnpm --silent cli plan "$sample"
corepack pnpm test
corepack pnpm verify
corepack pnpm package:check
git diff --check
```

Expect a workspace, a possibly partial report and descriptive recommendations. Inspect operationStatus before drawing conclusions. Keep output outside the sample. A missing local CLI entry usually means a stale or absent build. Use the [consumer recipe](../../README.md) only with a supplied artifact.

## Command reference

Use corepack pnpm before each script below. After frozen installation, expect exit zero for successful checks. Stop at the first unexpected result and keep the diagnostics. Compare with the same command on the trusted base.

| Task | When and expected result | Failure investigation and limits |
|---|---|---|
| install --frozen-lockfile | Clean setup or lock change, no resolution drift | Compare versions, registry and store write access. Do not thaw the lock or blindly approve ignored esbuild hooks |
| lint | Fast style and explicit type checks, zero warnings | Inspect the named rule and file. No runtime proof |
| typecheck | Fast strict no-emit compile | Trace types and workspace links, including expected negative type tests |
| boundaries | Before moving imports, graph accepted | Check manifests, exports, cycles and allowed package direction |
| contracts:check | After contract work, generated output matches | Compare both v1 schemas and generated files. Equality alone cannot prove semantics |
| contracts:generate | Only approved schema edits, overwrites generated types | Inspect generated diff and compatibility, never use to hide a failure |
| test:cli | Focused M6 run | Inspect command, streams and exit status. Other suites excluded |
| test | Entire Vitest suite | Isolate with corepack pnpm exec vitest run tests/m4/quality.test.ts. Check procfs and subprocess permissions for filesystem failures |
| build | Before cli, emits dist from packages | Inspect tsconfig.build.json and first compiler error. No installation proof |
| cli | After build, staged CLI runs | Check arguments and stable physical target. Use --silent before cli for JSON |
| package:build | Recompile and pack private tarball | Check npm, tar, staging and available disk. Never distribute the result |
| package:check | Inspect existing tarball and licenses | Rebuild stale artifacts, examine member list. No legal clearance |
| test:package | After packaging, offline installation, CLI and missing-resource controls | Check npm cache isolation, temp permissions and precise README recipe |
| verify | Required before PR, lint through installed package tests | Inspect earliest failing stage. Also run standalone package:check and Git checks |

Use git diff --check for unstaged whitespace and git diff --cached --check for staged changes. Run node scripts/community-check.mts after staging to check indexed Markdown links. Supply a full base commit SHA to list committed changes through HEAD. This requires Git history. Missing local Git objects, paths and anchors are different problems. The checker covers simple inline paths only.

If Corepack is missing, provision the trusted development toolchain before installation. EROFS at the pnpm store or EPERM at mkfifo, npm, Git or tar requires an authorized environment with those capabilities. Never remove a safety test to accommodate a restricted machine.

# Contributing to EFT

Read the [README](README.md), [development guide](docs/community/DEVELOPMENT-GUIDE.md), [roadmap](docs/roadmap/IMPLEMENTATION-ROADMAP.md) and [review classes](GOVERNANCE.md). Check existing issues and the [draft backlog](docs/community/BACKLOG.md). Agree on a small scope before writing code. Simple editorial fixes can proceed without an issue. Use the proposal process for sensitive work.

We welcome documentation, examples, approved translations, fixes, tests, synthetic fixtures, compatibility evidence, existing adapters, capability proposals, CLI, reporting, performance and architecture work within approved scope. Handle security privately via [SECURITY.md](SECURITY.md). New languages require prior approval.

## Contribution terms

External intake remains closed. These instructions describe the process once it opens. Read [Privacy and reporting](PRIVACY.md) before sharing information. Confirm permission from employers, clients and other rights holders when relevant. Disclose material AI assistance, check its output yourself and keep confidential inputs private.

Submit your work under [MPL-2.0](LICENSE). Read the [Developer Certificate of Origin 1.1](https://developercertificate.org/) and sign off each commit with `git commit -s` only if you can make that certification. No separate CLA is required. Retain third-party notices and identify the origin and license of reused material.

Your sign-off publishes your name and email in Git history. Before committing, check `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`. You can use your GitHub-provided noreply address. For your own latest unsigned commit use `git commit --amend --no-edit -s` before pushing. Never sign for someone else.

### Keeping the DCO check green

The required `dco` check compares each commit author and every declared co-author with their own Signed-off-by line. Keep Co-authored-by and Signed-off-by lines together in one final paragraph, separated from the description by a blank line. Indent quoted trailer examples. Ask co-authors to supply their own declarations. A green check cannot establish consent or ownership.

Match the author name and email exactly. If a co-author identity differs from their own sign-off, ask them to resolve it before submitting. This example uses fictional identities.

```text
docs: clarify contribution steps

Co-authored-by: Example Two <two@example.invalid>
Signed-off-by: Example One <one@example.invalid>
Signed-off-by: Example Two <two@example.invalid>
```

On your own fork branch, use `git fetch upstream` and `git rebase upstream/main` to update. GitHub's Update branch button can create an unsigned merge commit. Check all messages with `git log --format=full upstream/main..HEAD`. If you already pushed, coordinate before rewriting your own branch and use `git push --force-with-lease origin HEAD` only after checking the remote changes. Never rewrite shared branches. Expect a new review after an update.

Maintainers must retain the actual sign-offs when squashing and check the GitHub author email separately. A noreply trailer alone does not hide the commit email. Review both required checks (`verify` and `dco`) and CodeQL on the current revision.

## Choose one starting point

For an authorized internal branch use your existing repository access.

```sh
git clone https://github.com/teschdev/engineering-foundation.git engineering-foundation
cd engineering-foundation
git fetch origin
git switch -c fix/example-contribution origin/main
```

For external contributions, use a fork. Fork on GitHub, replace YOUR-USER with your account and use your fork as origin.

```sh
git clone https://github.com/YOUR-USER/engineering-foundation.git
cd engineering-foundation
git remote add upstream https://github.com/teschdev/engineering-foundation.git
git fetch upstream
git switch -c fix/example-contribution upstream/main
```

Use docs/topic, test/topic, fix/topic or feat/topic as appropriate. The codex/ prefix is optional for humans. Before editing follow the [clean setup](docs/community/DEVELOPMENT-GUIDE.md). Run verify on the trusted baseline. Find the right package in the [architecture guide](docs/community/CONTRIBUTOR-ARCHITECTURE.md). For adapters read the [worked example](docs/community/ADAPTER-DEVELOPMENT.md). Add [regression evidence](docs/community/TESTING-GUIDE.md) and update affected docs.

## Submit

On your authorized branch, replace the example path and message with the reviewed change.

```sh
corepack pnpm verify
corepack pnpm package:check
git diff --check
git status --short
git diff
git add -- docs/architecture/CLI.md
git diff --cached --check
git diff --cached
node scripts/community-check.mts
git commit -s -m "docs: explain partial CLI results"
git push -u origin HEAD
```

Follow the [PR guide](docs/community/PULL-REQUEST-GUIDE.md) to open and update the PR. Never push directly to main. Participation requires [respectful conduct](CODE_OF_CONDUCT.md), rights to contribute and disclosure of limitations.

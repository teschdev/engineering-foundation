# Contributing to EFT

**Contributions are open** to issues and single-author pull requests from forks. Read [Privacy and reporting](PRIVACY.md) before posting. Use synthetic examples and share only your own identifying information. Automated checks on a fork pull request wait for maintainer approval. Submitting does not promise review time or merge. Preview [one control for one ecosystem](docs/community/ECOSYSTEMS.md).

## First adapter contribution

1. Pick an ecosystem and check existing proposals. Describe the engineering property, the smallest passive signal and a counterexample in the [adapter proposal](.github/ISSUE_TEMPLATE/adapter-proposal.md). Small corrections to existing work can go straight to a PR.
2. For a new language or capability, get the [scope decision](GOVERNANCE.md) before implementation. An approved issue can record that decision. Link it in your PR. Include any required design or security review.
3. Follow the fork instructions below. Submit one focused change with synthetic tests for positive, negative and uncertain evidence. Document the versions and limits. Never execute the project being inspected; the one exception is the isolated build of `setup check` ([ADR-030](docs/adr/DECISION-REGISTER.md)).
4. Run the checks below and sign off each commit. After a maintainer approves them, GitHub Actions process commit metadata and publish logs. Keep real reports, private paths and personal data out of examples. Report vulnerabilities through [SECURITY.md](SECURITY.md).

## Pull requests from forks

- Send your own work only. Pull requests with co-authors or commits by other people are not accepted yet.
- Tick the international processing consent in the pull request template. Read [what it covers](PRIVACY.md#international-processing-consent-for-pull-requests) first. Without it, maintainers will not run checks on or merge your pull request. You can still open an issue.
- Checks start only after a maintainer confirms the consent and approves the run. Each update may need a new approval.

## Contributions prepared by AI agents

An agent may prepare a contribution. The same rules, checks and review apply.

- A person must be responsible for the GitHub account that authors the commits and opens the pull request. That person reviews the diff, answers the review and is accountable for the change.
- The Developer Certificate of Origin is that person's declaration. An agent cannot certify it on its own, and an operator or platform must not add a sign-off for someone who has not agreed to it. The sign-off must match the commit author.
- That person also gives the international processing consent for their own data.
- State in the pull request that an agent prepared it and name the platform. If a third party funds or pays for the work, say so.
- A public task or bounty reference is enough to identify the work. Do not post wallet addresses, keys or private session data.
- Report only the checks that actually ran, with their results.

## Contribution terms

Read [Privacy and reporting](PRIVACY.md) before sharing information. Confirm permission from employers, clients and other rights holders when relevant. Disclose material AI assistance, check its output yourself and keep confidential inputs private.

Submit your work under [MPL-2.0](LICENSE). Documents whose SPDX header says `CC-BY-4.0` are the exception: submit changes to them under [CC BY 4.0](LICENSES/CC-BY-4.0.txt) and keep the header. Read the [Developer Certificate of Origin 1.1](https://developercertificate.org/) and sign off each commit with `git commit -s` only if you can make that certification. No separate CLA is required. Retain third-party notices and identify the origin and license of reused material.

Your sign-off publishes your name and email in Git history. Before committing, check `git var GIT_AUTHOR_IDENT` and `git var GIT_COMMITTER_IDENT`. You can use your GitHub-provided noreply address. For your own latest unsigned commit use `git commit --amend --no-edit -s` before pushing. Never sign for someone else.

### Keeping the DCO check green

Check author, committer, web email and sign-offs before pushing. Prefer GitHub noreply addresses. Each contributor must supply their own sign-off. Stop before merging if the final identities, email addresses or trailers differ from the verified record.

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

# Opening a pull request

1. Read [contribution steps](../../CONTRIBUTING.md), classify the highest effect under [governance](../../GOVERNANCE.md), check for duplicate work and link any required proposal. Record the base commit. Do not start unapproved features.
2. Work on one branch. Add the smallest relevant test and keep commits understandable. Prefer a short imperative subject such as test: cover incomplete evidence. Explain the reason and compatibility in the body. No local hook or release automation is required.
3. For a fork run git fetch upstream and git merge --signoff upstream/main on your topic branch. Internal authors use git fetch origin and git merge --signoff origin/main. Resolve conflicts with the affected owners. Repeat the [full checks](DEVELOPMENT-GUIDE.md), inspect all staged files and push only to your own authorized branch.
4. On GitHub select **Compare & pull request**, choose main in the teschdev/engineering-foundation repository as the base and your branch as head. Review Files changed, select the appropriate readiness state and complete the [template](../../.github/pull_request_template.md). GitHub CLI is optional. Include actual results and missing evidence. Keep sensitive details out of the PR.
5. Check Actions for the latest revision. Explain each response, fix the cause, add regression evidence where applicable, rerun checks, push normally and request fresh review. Avoid rewriting shared history. A prior favorable comment cannot cover a new push. Track the main run after authorized human integration.

## Two examples

**A · Explain an existing exit code.** Identify the confusing sentence in the CLI reference, link the current exit behavior, reproduce the example and report verify, package and link checks. State why there is no product change. No issue required.

**D · Change a workflow dependency.** Link the approved proposal and compare old and new upstream releases, exact SHAs, token access, cache behavior and runtime. Supply positive and negative runs, known limits, rollback and a security review. Identify the trusted source that prevents the proposal from approving itself. An apparent green status alone is insufficient.

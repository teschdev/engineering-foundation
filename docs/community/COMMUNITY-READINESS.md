# Community readiness evidence

Community Readiness prepares participation. It does not open the repository, start M10, grant access or authorize distribution. See the [testing strategy](../testing/TESTING-STRATEGY.md), [decisions](../adr/DECISION-REGISTER.md) and the [roadmap](../roadmap/IMPLEMENTATION-ROADMAP.md). The current CLI offers assessment. Setup design is approved, implementation awaits a separate milestone. Continuous enforcement is planned later. Proposed technology support is under investigation until qualified. No public delivery schedule, marketplace or automatic release is planned here.

## Participation decision

On 27 December 2026 the Product Owner, Diego Tesch Gramelich, opened intake for public issues and single-author pull requests from forks. Source availability, opening participation and package distribution remain separate decisions. This decision authorizes no release or registry publication. It is a documented project assessment, not a professional legal opinion. It includes the GOV-001 reassessment required by the [security model](../architecture/SECURITY-MODEL.md). The exact revision and evidence are held in the maintainer's private record. Items still unchecked below are not claimed as complete.

- Fork workflows require maintainer approval for all external contributors. The maintainer confirms the [international processing consent](../../PRIVACY.md#international-processing-consent-for-pull-requests) before approving.
- Integration keeps branch protection, required checks, independent review, Product Owner approval and human squash merge.
- Known limits. One person reads the backup inbox and there is no third reviewer, so a case involving both moderators may stall or expose sender metadata. No specific international transfer instrument is identified for the private Gmail channels, so send only the minimum needed.
- Reassess on a new provider, integration or recipient, a change of workflows or settings, co-authored contributions, a data subject objection, an incident or a change in applicable rules.
- To reverse, restrict pull requests to collaborators, limit issues and restore the closed notices.

## Evidence map

| Matrix | Source and acceptance target |
|---|---|
| A | [Setup](DEVELOPMENT-GUIDE.md), clean contributor simulation and consumer recipe |
| B | [Governance](../../GOVERNANCE.md), accountable human roles and decisions |
| C | Protected surface below, independent classification of direct and indirect changes |
| D | [Threats](COMMUNITY-SECURITY-MODEL.md), residual risks and stop conditions |
| E | [Integration](MAINTAINER-GUIDE.md), exact revision, permissions and trusted evidence |
| F | [Supply chain](COMMUNITY-SECURITY-MODEL.md#dependency-review), inventory and reviewed advisory delta |
| G | [Entry paths](../../README.md#find-your-path), clean tracked links, trace to normative references |
| H | [Review classes](../../GOVERNANCE.md#review-matrix), apply the highest effect |
| I | [Rights](../../GOVERNANCE.md#proposals-and-rights), no professional legal opinion, see the accepted risks |
| J | Separate opening and release gates below |
| K | [Fault detection](TESTING-GUIDE.md), PR experiments and limitations |
| L | [Draft issues](BACKLOG.md), triage before publication |

## Protected surface

| Layer | Controls, inputs and proof | Responsible review and limit |
|---|---|---|
| 1 Code and architecture | packages/** including manifests, exports, Core, infrastructure, adapters, catalog, policy and reporting, schemas/v1, generated types and scripts/boundaries.mts and contracts.mts. Check graph and v1 counterexamples | Architecture reviewer. Regeneration alone cannot prove compatibility |
| 2 Lint, types and tests | eslint.config.mjs, tsconfig*.json, tests/**, fixtures, selection, coverage, thresholds and future overrides. Inspect negative assertions and collection | Independent reviewer. Counts alone cannot prove effectiveness |
| 3 Verification | .github/** including CODEOWNERS itself, scripts/**, package.json, .node-version, pnpm workspace and lock, registry settings, patches, README recipe, licenses, runner settings, rules and release access | Owner and security review. CI failures stop jobs. Remote merge blocking remains unproven |
| 4 Text and instructions | AGENTS.md, bootstrap, M0, governance, security, support, templates, roadmap, product, architecture, specifications, ADRs, test records, ignore rules and notices | Owner. A policy file records intent |

The indexed link check resolves simple inline paths only. Its change list is advisory and covers both sides of renames. For PRs, CI checks both parents of the synthetic merge and compares its tree with the event base. For pushes to main it compares the entire push against the previous tip, using the empty tree on branch creation. Independently inspect the exact base-to-head diff, including new wrappers, symlinks, config inheritance, suppressions, modes, ignored paths and indirect inputs. Never use the proposed checker as its own authority.

## Before external contributions

Use these checks to assess readiness and repeat them after changes to safeguards or ownership.

- [x] Confirm private security intake, moderation and alternate contacts. Test reporting and conflicts. Complete contributor rights, conduct licensing and third-party review.
- [x] Appoint real eligible human owners. Prepare .github/CODEOWNERS with a general fallback first and more specific paths last for all four layers including itself. Verify syntax, access and path resolution. No assignments are assumed.
- [x] Resolve GOV-001. Verify effective branch protection and ruleset details on the destination. Keep the seven [human controls](../../GOVERNANCE.md). Require updated PRs, eligible independent and owner approvals, stale dismissal, review of the latest push, resolved conversations and required checks bound to trusted sources. Disallow bypass, direct or forced pushes and deletion. Demonstrate rejection of missing checks, stale approvals and unauthorized paths in an authorized environment.
- [x] Verify isolated fork execution and trusted policy enforcement. Record inaccessible controls separately. Test the path without secrets or elevated permissions.
- [x] Review all available refs, deleted history where accessible, tags, submodules, LFS, binaries, fixtures, reports, commercial references, logs, caches, artifacts, releases, issues, PRs and attachments. Check privacy, provenance, credentials and notices. Use only approved offline tools with synthetic controls and redacted results. Record versions, coverage, gaps and remediation. Never send private content to a scanner.
- [x] Obtain explicit risk disposition, independent review, final PO acceptance and separate visibility and invitation decisions.

### Evidence, 30 December 2026

- Owners. CODEOWNERS has a general fallback followed by paths for the four layers, with two owners.
- Branch protection. The main ruleset is active with no bypass actor. It requires a pull request, code owner approval, approval of the latest push, stale dismissal, resolved conversations, verify, dco and CodeQL, and blocks deletion and forced pushes. Rejection was observed for a failing verify (#4), an unsigned commit (#75) and a direct push to main. On #78, a new commit dismissed an existing approval and the pull request returned to blocked.
- Fork execution. The first external pull request (#57) waited for maintainer approval and ran with a read-only token and no secrets. The maintainer confirmed the Actions settings, which the review session could not read. A pull request can still change its own workflow, so code owner review remains the control.
- History and records. Gitleaks 8.30.1, run offline after detecting a synthetic control, scanned all fetched refs, issue and pull request text, CI logs and the two CodeQL artifacts. The two findings are synthetic canaries in tests. No tags, releases, submodules, symlinks, binary files, attachments or company references were found. Commit metadata holds maintainer, contributor and platform addresses.
- Gaps. Deleted history was not accessible. Caches were listed by the maintainer as CodeQL only and their contents were not inspected. The one CodeQL result, in the TypeScript adapter graph, was judged a false positive.

### Intake, rights and acceptance, 30 December 2026

- Intake. The maintainer reports that the private email channels, a test report through private vulnerability reporting and a conflict simulation with the backup reader worked as described. The review session did not observe these tests.
- Rights. The maintainer confirms that no employment or client agreement gives another party rights over the project code. The one external commit on main has a matching sign-off.
- Licensing and third party. Code is MPL-2.0, and documents whose header says so are CC BY 4.0. The packaged dependencies are permissive and ship their license files and notices. The conduct text adopts no external text. No marker of copied code was found, which does not prove originality.
- Acceptance. The Product Owner, Diego Tesch Gramelich, gives final acceptance and accepts the risks below. Independent review is the code owner approval of the pull request that adds this record. The Product Owner keeps the repository public. That decision is separate from the invitation to contribute, which stays as in the participation decision above.
- Revision and review. This record refers to revision b4bd9cb42d47e550c89f07400573967514d172a9. Reconsider it on the triggers listed under the participation decision.

Accepted risks:

1. One person reads the backup inbox and there is no third reviewer, so a case involving both may stall or expose sender metadata.
2. The private channels use Gmail, with no specific international transfer instrument.
3. A pull request can change its own workflow. Code owner review and manual approval of the run are the controls.
4. The audit did not reach deleted history or cache contents.
5. Ten early commits by the maintainers, three of them merge commits, have no matching sign-off and are left as they are.
6. No professional legal opinion was obtained.
7. Agents cannot approve under [governance](../../GOVERNANCE.md). The approval on #57 was submitted by an AI assistant on the maintainer's instruction, and the approval on #50 states that it is an automated review and not a human code review. Both are recorded as exceptions. Later approvals are made by a person.
8. No security backup is designated, so a report may wait while the security contact is unavailable.

## Before distribution

Require authorization for recipients, package identity, channel and terms even for private circulation. Rebuild from approved sources, verify exact artifact, offline use, provenance, licenses, notices, source obligations and support claims. Reassess advisories and governance. Registry publication, tags and releases each need distinct approval. No publication credentials belong in PR jobs.

# Community readiness evidence

Community Readiness prepares participation. It does not open the repository, start M10, grant access or authorize distribution. See the [testing strategy](../testing/TESTING-STRATEGY.md), [decisions](../adr/DECISION-REGISTER.md) and the [roadmap](../roadmap/IMPLEMENTATION-ROADMAP.md). The current CLI offers assessment. Setup design is approved, implementation awaits a separate milestone. Continuous enforcement is planned later. Proposed technology support is under investigation until qualified. No public delivery schedule, marketplace or automatic release is planned here.

## Participation decision

External contributions remain closed. On 26 December 2026 the Product Owner authorized publication of the draft in [PR #10](https://github.com/teschdev/engineering-foundation/pull/10) for review only. Source availability, documentation approval, opening participation and package distribution are separate decisions. Neither merge nor successful checks activate intake.

- The maintainer must document public automation, metadata exposure, retention and access. The independent reviewer checks evidence against the final revision. Public logs and Git history may expose contributor identities.
- The moderation lead and backup must verify [conflict handling](../../PRIVACY.md#requesting-a-replacement) with synthetic messages. Test a conflicted primary with an available backup, an unavailable backup, a conflicted backup and both conflicted. Verify access, replies and deletion without involving a conflicted party. No independent replacement channel is verified. Cases may stall or expose sender metadata.
- Before opening, the PO must record the exact revision, scope, date, responsible person, evidence, residual risk decision and reassessment triggers under [governance](../../GOVERNANCE.md). Link the decision here and update all entry points together. Reassess when channels or automation change.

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
| I | [Rights](../../GOVERNANCE.md#proposals-and-rights), legal decision still required |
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

- [ ] Confirm private security intake, moderation and alternate contacts. Test reporting and conflicts. Complete contributor rights, conduct licensing and third-party review.
- [ ] Appoint real eligible human owners. Prepare .github/CODEOWNERS with a general fallback first and more specific paths last for all four layers including itself. Verify syntax, access and path resolution. No assignments are assumed.
- [ ] Resolve GOV-001. Verify effective branch protection and ruleset details on the destination. Keep the seven [human controls](../../GOVERNANCE.md). Require updated PRs, eligible independent and owner approvals, stale dismissal, review of the latest push, resolved conversations and required checks bound to trusted sources. Disallow bypass, direct or forced pushes and deletion. Demonstrate rejection of missing checks, stale approvals and unauthorized paths in an authorized environment.
- [ ] Verify isolated fork execution and trusted policy enforcement. Record inaccessible controls separately. Test the path without secrets or elevated permissions.
- [ ] Review all available refs, deleted history where accessible, tags, submodules, LFS, binaries, fixtures, reports, commercial references, logs, caches, artifacts, releases, issues, PRs and attachments. Check privacy, provenance, credentials and notices. Use only approved offline tools with synthetic controls and redacted results. Record versions, coverage, gaps and remediation. Never send private content to a scanner.
- [ ] Obtain explicit risk disposition, independent review, final PO acceptance and separate visibility and invitation decisions.

## Before distribution

Require authorization for recipients, package identity, channel and terms even for private circulation. Rebuild from approved sources, verify exact artifact, offline use, provenance, licenses, notices, source obligations and support claims. Reassess advisories and governance. Registry publication, tags and releases each need distinct approval. No publication credentials belong in PR jobs.

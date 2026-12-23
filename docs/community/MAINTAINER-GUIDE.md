# Maintainer procedure

## Origin checks before merge

Review every contribution commit in the current PR against its base. Inspect author identity and Signed-off-by trailers with `git log --format=full BASE..HEAD` using verified commit IDs. Exclude upstream history already in the base. Check co-author certification, third-party permissions and notices separately. Stop on missing or ambiguous evidence and ask the responsible contributor to correct it. Repeat after changes. Preserve attribution and the original sign-offs in the squash message, retain the PR record and check the result. Never invent a trailer.

Before squashing, check the final author name, public email, co-authors, original sign-offs and reviewed content. Stop if the platform would change attribution or disclose an unintended email. Keep a restricted record of the base, reviewed commit IDs, approval, checks, final commit and tree comparison. Recheck after integration. Resolve discrepancies with the contributor and never fabricate a retrospective declaration.

## Triage

Confirm authorization and screen for sensitive material before further circulation. Send incidents to [private handling](../../SECURITY.md). For ordinary issues identify the expected behavior, revision and smallest synthetic reproduction. Search duplicates, classify by [risk](../../GOVERNANCE.md), use [backlog labels](BACKLOG.md) and request missing evidence. Record a decision or a blocker. Leave legitimate reports open while capacity is limited. Never promise dates or automatically close by age.

## Independent review

Use policy from the trusted base. Verify repo, PR, base SHA, head SHA, tested commit, tree, reviewer identity, date, run URLs and result independently. Compare the entire base-to-head diff including deletes, renames, modes, binary files and indirect configuration. Classify by effect, including changes to the checker itself. Never run an untrusted checkout on a privileged host.

Review scope, correctness, dependency direction, public contracts, assessment semantics, compatibility, filesystem effects, licensing, supply chain, documentation and performance where relevant. Compare collected tests, inputs, fixtures, skip flags, assertions, thresholds and negative evidence. Require a justified equivalent when a test disappears. A lower count warrants investigation. A higher count cannot establish coverage.

Record each finding with location, scenario, impact, reproduction, recommendation and resolution condition. Separate blocker, required correction, suggestion, observation and known limitation. Block on the first two until resolved. Do not demand personal style changes already covered by tooling.

## Integration

- Confirm exact CI identity and complete steps against the [security model](COMMUNITY-SECURITY-MODEL.md). Require trusted evidence for the proposed content against the current base. Inspect the synthetic merge tree on PR runs and head evidence separately. Invalidate conclusions on any update or conflict resolution.
- COMMENTED can record a procedural opinion. APPROVED is a formal review state. CHANGES_REQUESTED requires resolution. Verify author independence and dismiss stale decisions. A bot or agent opinion cannot grant human authority.
- Require the seven [governance controls](../../GOVERNANCE.md), resolution of blocking conversations, relevant architecture, security and legal decisions and explicit PO merge authorization. No automatic merge. Use human squash only when approved. Stop if the strategy or resulting content is unclear.
- Confirm the integrated commit and tree against the reviewed result, main CI and exact revision. After synchronization authorization run git fetch origin main, git switch main, git merge --ff-only origin/main, git rev-list --left-right --count HEAD...origin/main and git status -sb. Expect 0/0 and a clean tree. Repeat the full checks and compare the license. Escalate discrepancies before further work. Preserve the acceptance record separately from the merge.

## Maintenance

Reassess dependencies, advisories, support claims and risks on relevant changes and before distribution. Require an explicit decision for incompatible changes and document migration, deprecation, owner and verification. Maintain [release notes](../RELEASE-NOTES.md) separating unreleased work, private candidates and actual releases. Every release needs a new authorization. No release job belongs in contribution checks.

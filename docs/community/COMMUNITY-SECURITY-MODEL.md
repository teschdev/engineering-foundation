# External contribution threat model

Protect source, user data, engineering evidence and human authority. This is a review model. Required evidence below describes what reviewers must obtain. A missing critical proof blocks the affected operation. Severity is prospective. H means high, C critical, M moderate. P denotes the owner, R independent review, Mnt authorized maintenance and S a security contact pending appointment. Escalate uncovered roles to the owner. Stop for newly identified high or critical risks.

| Asset and boundary | Scenario and impact | Severity and owner | Prevention | Detection and evidence | Residual and stop condition |
|---|---|---|---|---|---|
| Private tree to fork | Malicious contributor copies private history | C P | Restrict access and review history before opening | Inventory refs and permissions | Copies persist, stop on uncertain rights |
| Account to branch | Stolen access introduces a backdoor | C P | Least privilege and independent review | Check actor, diff and access history | Session theft, stop on identity doubt |
| Admin to rules | Compromised maintainer changes bypasses | C P | Separate authority and restrict bypass | Compare rules and audit trail | Single administrator, stop on drift |
| AI to implementation | Unreviewed generated code hides effects | H R | Human explanation and reproduction | Inspect side effects and negative tests | Rare paths, reject unexplained behavior |
| Issue, PR or file to agent | Prompt injection requests execution or disclosure | H R | Treat text as data, no privileges | Synthetic refusal case and tool record | Social engineering, stop on extra authority |
| PR to governance | AGENTS, owners or approval policy changed to authorize the PR | H P | Apply base rules and separate activation | Review old and new policy and approvals | Base compromise, block self-approval |
| Workflow to status | Conditional skip, tolerated failure or spoofed job hides regression | H Mnt | Require trusted workflow identity and complete results | Compare SHA, event and individual steps | Same-name checks, block missing or ambiguous proof |
| Script to CI | Wrapper swallows a failure | H R | Check command composition independently | Known failed check must propagate | Indirect scripts, block false success |
| Test to result | Removed assertions or skipped tests conceal faults | H R | Preserve invariants and collection | Compare suites and targeted mutations | Unseen cases, reject unexplained lost detection |
| Fixture to expectation | Tailored data masks a defect | H R | Independent expected results | Paired positive and negative examples | Biased sample, block circular evidence |
| Coverage to decision | Exclusions or changed thresholds inflate confidence | M R | Review selection and defaults | Compare included files and config | Partial metrics, block unexplained narrowing |
| Schema to consumer | Relaxation plus regeneration admits invalid data | H R | Keep independent v1 examples | Old negative and semantic tests | New shapes, block incompatible output |
| Config to compiler | Strictness or source scope removed | H R | Compare effective flags and inputs | Invalid type must fail | Casts hide defects, block accepted mismatch |
| Config to lint | Ignores or disables weaken checks | H R | Inspect rules and overrides | Explicit any counterexample | New paths, block unexpected success |
| Imports to Core | Alias, export or changed rule bypasses boundaries | H R | Compare trusted graph and manifests | Prohibited import must fail | Indirection, block newly accepted edge |
| Defaults to limits | Hidden config changes resource budgets | H R | Review effective options | At-limit and over-limit examples | Combinations, stop on unbounded behavior |
| Registry to install | Malicious direct package executes code | C S | Approve need, publisher, version and license | Review manifest and integrity delta | Publisher compromise, block unknown origin |
| Lock to transitives | Compromised nested release enters build | H S | Frozen install and reviewed resolutions | Reconcile components and advisories | Hash can pin malware, block unexplained delta |
| Lifecycle to host | Unexpected install script executes | C S | Reject unapproved hooks, isolate installs | Inspect manifests and logs | Prebuilt binaries, block new hooks |
| Action to runner | Moving ref compromises source | C S | Pin reviewed full commits | Verify release, SHA and runtime | Upstream compromise, block mutable refs |
| Fork to runner | Privileged checkout grants write access | C S | Ephemeral read-only context without secrets | Inspect event and permissions before running | Remote overrides, block privilege |
| Metadata to shell | Expression interpolation executes input | H S | Keep metadata out of scripts | Trace input and test inert strings | New shell paths, reject unsafe interpolation |
| Runner to token | Persisted credential enables misuse | C S | Disable persistence and minimize token | Check checkout and effective permissions | Ambient access, stop on unexpected write |
| Secrets to logs | Output exposes credentials | C S | No PR secrets, synthetic fixtures only | Local redacted scan and incident record | Missed patterns, stop on suspicion |
| Cache to trusted job | Poisoned restore changes behavior | H Mnt | No shared restore across trust levels | Review keys and restore log | Implicit cache, block cross-trust reuse |
| Artifact to consumer | Altered package promoted from PR | C Mnt | Rebuild from authorized source | Check contents, digest and provenance | Build compromise, block unknown source |
| CI to release | Unauthorized registry publication | C P | No release credentials or publication in checks | Inspect triggers and destinations | External account, block publishing step |
| Consumer to report | Sensitive project data exfiltrated | C S | Synthetic samples, bounded passive reads | Inspect sanitized streams and sentinels | Indirect identifiers, stop on sensitive output |
| Target to process | Config executes or writes during audit | C S | Use bounded infrastructure only | Trap and compare before/after files | Filesystem races, block effects |
| Attachment to operator | Untrusted binary compromises workstation | H S | Reject unjustified binaries | Check type, size, hash and provenance | Ambiguous files, stop on missing origin |
| Fork to CI capacity | Resource abuse delays checks | M Mnt | Review execution and measure budgets | Monitor duration and queue | Bursts, halt excess work |
| Concurrent base to merge | Concurrent edits invalidate tested result | H Mnt | Recheck combined tree | Compare base and integration result | Final race, stop on base change |
| Push to review | Stale approval covers new content | H R | Invalidate and reconfirm | Compare reviewed and actual head | Editable history, stop on mismatch |
| Report to decision | Fabricated logs hide failures | H R | Obtain original run independently | Match IDs, tree, counts and exits | Runner compromise, reject unsupported claims |
| Agent to approval | Compromised reviewer impersonates authority | H P | Independent human authority | Confirm identity and review state | Shared accounts, block agent-only approval |
| Message to operator | Urgency induces policy bypass | H P | Confirm via known private channel | Record decision outside the request | Collusion, block unverified exception |

## CI boundaries

[Foundation](../../.github/workflows/ci.yml) handles push and pull_request. Treat branch and fork code as untrusted. A PR run can test a synthetic merge. Record both parent revisions and the tested tree. Confirm the expected Actions app, workflow path, event, run attempt and verify job with every required step successful. Reject absent, duplicate, skipped, neutral, cancelled, stale, timed-out or tolerated failures. There is one unconditional job. A future aggregate must explicitly check every prerequisite even when one fails or skips.

Use a fresh hosted runner, contents read, no persisted credentials, shared package cache, secrets, write tokens, ID token, publication or artifact promotion. Verify remote fork settings before accepting forks. Never execute untrusted checkout via pull_request_target, privileged workflow_run, issue comments or persistent internal runners. Do not interpolate user content into shell. Inspect workflow changes before execution. Pin Actions to reviewed official release commits and revisit on advisories and runtime changes.

A PR can modify its workflow and checker. Compare the proposed files with trusted base controls as data. Only protected external policy or independent trusted verification can enforce that separation. A local pass cannot prove it.

## Dependency review

Compare direct, transitive, runtime and development versions with the [locked inventory](../../pnpm-lock.yaml) and the installed licenses and notices. Verify each bundled license and TypeScript ThirdPartyNoticeText.txt against integrity-checked upstream packages. Require a reason, alternatives, maintenance evidence, publisher, license, version, registry, integrity, permissions, hooks, binary provenance, downstream impact and removal plan. Check the installed package separately. Never approve ignored scripts by default. No dependency auto-merge, blanket update or override to conceal incompatibility.

The lock pins Vitest and @vitest/mocker 4.1.12 and minimatch 11.0.13. Historical development advisories refer to earlier versions. Run Vitest in isolation without an exposed server. Recheck dependency resolution and advisories before release. A feed lookup cannot establish safety. See [incident handling](../../SECURITY.md).

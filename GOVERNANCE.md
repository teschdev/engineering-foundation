# Who decides

**External contributions remain closed.** Wait for a separate Product Owner opening decision and public announcement before submitting issues or pull requests. This guidance describes the proposed process.

See the [readiness record](docs/community/COMMUNITY-READINESS.md#participation-decision) for outstanding controls. The proposed [community scope](docs/community/ECOSYSTEMS.md) includes proposals and pull requests for passive technology adapters, controls, tests, fixtures and documentation. Apply the matrix below to the actual change. A proposed technology is not a support commitment or merge approval. Existing [contribution terms](CONTRIBUTING.md), review requirements and branch protections remain in force. The Product Owner (PO) decides scope, architecture, policies, contracts, dependencies, licensing, governance, release, distribution and risk acceptance. Record the decision, evidence, date, named accountable person and reconsideration trigger. No new high or critical risk can be accepted by implication.

An authorized maintainer triages, checks provenance, coordinates reviews and may perform a human merge only with explicit PO approval. An independent reviewer evaluates the exact revision and documents evidence. The security contact, once appointed, coordinates private incident handling. After opening, a contributor may propose work in any area and remains accountable for every change. An author cannot be the sole approver. If no independent eligible reviewer exists, wait. A second role on the same account does not establish independence.

## Review matrix

Apply the highest transitive risk. Every class requires a dedicated branch, PR, successful CI on the revision, independent review, PO approval, human merge and no direct push to main. These seven controls require human enforcement. See [review procedure](docs/community/MAINTAINER-GUIDE.md).

| Class | Examples | Additional review and proof | Stop when |
|---|---|---|---|
| A | Non-normative prose, small examples | Editorial review, check links and reproduce examples | Misleading behavior or broken recipe |
| B | Bug, adapter, discovery, CLI, reporting, compatibility, fixture | Area review, regression and adjacent cases | Missing scope, circular expectations or regression |
| C | Core, schemas, policy, capability, architecture, public API | Prior PO decision and independent design review, old consumers, negative contracts and migration | Unapproved semantic or compatibility change |
| D | Checks, dependencies, filesystem, authorization, packaging, workflows, approval rules, agent instructions, license | Specific PO authorization, independent security review and legal review where relevant, threat and failure evidence | Self-approval, unexplained authority, weaker control or missing proof |

## Proposals and rights

Discuss significant features and sensitive changes first. For new capabilities, languages, structural dependencies, security or commercial changes, active operations, compatibility breaks and class C designs, write a short proposal with problem, goal, alternatives, recommendation, risks, affected contracts and policies, migration, relevant ADRs, test strategy and acceptance criteria. Wait for the PO before implementation or an ADR. Ordinary corrections need no RFC.

For initial source publication and external contributions, the PO may document a scoped decision to proceed without a standing requirement for a professional legal opinion. Record the exact revision, evidence of rights, privacy assessment, unresolved risks, owner and reconsideration triggers. Decide source publication and contribution intake separately. Retain independent review and all applicable legal obligations. Pause affected work for qualified advice if ownership, license compatibility or the lawful handling of personal data remains materially uncertain. This exception excludes executable releases, registry publication and changes to licensing terms.

Keep MPL-2.0 and third-party notices. Document provenance and authorization including employment or third-party restrictions. Require DCO 1.1 sign-off on each contribution commit. No separate CLA, copyright transfer or additional relicensing permission is required. A sign-off attests to origin under an adopted policy. Cryptographic signing authenticates a different property. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Assistance and authority

Human and AI-assisted contributions use the same criteria. Explain material assistance, what a human reviewed and how results were reproduced. Never supply private conversations, proprietary targets or secrets. No AI vendor is required. Agents may advise and report reproducible findings. They cannot approve, grant permissions, merge, release or accept risk. Use an independent human reviewer with the same evidence if optional automation is unavailable.

Apply the trusted base policy to the entire PR. Never let proposed policy changes authorize themselves. Separate activation from the review of a new rule.

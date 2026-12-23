# PRD — v0.1
## Outcome
A developer can inspect an Angular workspace without modifying it, understand engineering gaps with traceable evidence, and obtain an actionable plan. No LLM or credentials required.

## Functional requirements
| ID | Requirement | Scope |
|---|---|---|
| RF001–004 | Detect workspace, projects, technologies, versions and tools; resolve applicable capabilities | v0.1 |
| RF005–008 | Assess four layers; collect evidence; identify gaps and risks; propose recommendations | v0.1 |
| RF009–012 | Persist baseline, detailed change plan, authorized apply, preserve configurations and resolve conflicts | Later |
| RF013–016 | Verify controls, demonstrate effectiveness, detect regressions, report human/JSON | Reporting v0.1; active verification and regression enforcement later |
| RF017–020 | Agent instructions, extension contracts, multi-technology model, greenfield/brownfield | Detection and contracts v0.1; generation later |
| RF021–026 | Distinguish unexecuted checks, passive audit, capability selection, change records, policy evaluation and limitations | Audit/selection/policy v0.1; change records later |

## Acceptance
All 16 approved capabilities have documented evidence and limitations; unsupported or ambiguous cases remain unknown. CLI detect/audit/plan works on reference fixtures, supports human and JSON output, and never writes to target by default. Core has no Angular dependency. Tests demonstrate negative cases and non-mutation. No global maturity score. A missing required check must not be represented as passing. Passive assessment may be incomplete without being an execution error.

## Nonfunctional
Linux/macOS/Windows target; reproducible dependencies; noninteractive CLI; no arbitrary remote execution, no secret disclosure, no source transmission; no evaluation of executable project configs in passive mode. Distinguish violations from tool errors. Limit filesystem traversal to authorized root. Version public schemas and contracts.

## Exclusions
No apply, automatic fixes, baseline persistence, agent execution, LLM integration, SaaS, database, queues, workers, billing, marketplace, PR automation or deployment in v0.1. Active execution is a future opt-in mode, not a requirement for this release.

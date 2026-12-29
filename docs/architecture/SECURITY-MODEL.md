# Passive inspection security model

The operator authorizes one local root. Run the installed EFT from a trusted
environment with a trusted Node runtime, OS, module search path, schemas,
clock and official adapters. Arguments, filenames, manifests, dependencies
under the target, ASTs, instructions, workflows, claims and historical results
are untrusted data. Only infrastructure reads the target. Adapters receive
the bounded inventory, never handles. Core receives plain observations through
trusted guards. External producers own authentication, revision binding and
freshness. Report consumers must protect metadata and check process status
before parsing. Never interpret returned identifiers as commands or HTML.

## Approved M7 threat inventory

Likelihood describes ease of supplying inputs, not incident frequency.
Severity is before controls. The table defines verification obligations,
not claims of completed verification.

| Threat | Preconditions and impact | Control and required proof | Remaining boundary |
|---|---|---|---|
| A01–03 traversal, symlinks, hardlinks | Crafted tree, critical disclosure | Check every root component, physical path, link count and opened identity. Exercise inside and outside links | Stable local namespace |
| A04–05 replacement and mounts | Concurrent writer or mount authority, critical disclosure | Compare pre-open, descriptor and final observations. Synchronize substitutions in tests | No atomic tree snapshot or hostile mount isolation |
| A06–07 special objects and exhaustion | Crafted tree, high availability impact | Reject special types, nonblocking reads, bounded inventory, FIFO and sparse fixtures | Local filesystem must respond |
| A08–10 ambiguous data and YAML expansion | Crafted documents, high integrity and availability impact | Strict decoding, depth and key checks, no alias expansion, generated cases | Parser construction costs |
| A11–13 AST, inheritance, incomplete graphs | Crafted sources, high cost or false absence | Parse in memory, cap traversal, preserve uncertainty, compare graph oracles | Dynamic behavior unavailable |
| A14–16 code, instructions, network | Project-controlled inputs, critical execution or disclosure | No loaders, installs, active checks, writes or network. Sentinels and instrumented calls | Observed paths only |
| A17–20 forged links, scopes, history and compliance | Invalid observation, high to critical false decisions | Schema plus ownership checks, frozen outputs, policy and mutation tests | Trusted producers |
| A21–23 expansion, terminal injection, broken streams | Large or hostile metadata, high cost or disclosure | Count final output, reject unsafe strings, test process failures | Partial bytes on broken pipes, incomplete secret recognition |
| A24–25 compromised or incomplete runtime | Dependency or build compromise, critical | Frozen install, advisory and license review, offline package removal tests | No defense against a compromised toolchain |
| A26 unsupported platform | Missing physical primitives, high | Reject unsupported inspection, require native evidence | Linux with accessible procfs only |
| A27 GOV-001 | Bypass of human controls, high | Preserve the seven controls in [governance](../../GOVERNANCE.md) and verify effective branch rules before opening | Configuration alone cannot demonstrate enforcement |

The supported environment is a stable Linux tree on a trusted local filesystem
with readable procfs. WSL evidence would concern Linux only. Windows junctions,
reparse points, drive/UNC and extended paths, ADS, reserved names and case folding
cannot be treated as POSIX paths. macOS case and Unicode normalization, physical
resolution and descriptor verification require independent native evidence.
Without equivalent primitives neither platform can inspect targets. A lexical
fallback, platform mocks or successful metadata commands do not establish support.
Native helpers would add distribution and maintenance obligations outside M7.

A verified escape, target execution or write, unauthorized network, secret leak,
false compliance, invalid successful report, relevant unbounded availability
failure, lost regression, broken package, unsupported claim, license violation,
unresolved relevant high advisory, missing CI, review or owner acceptance blocks
delivery. Record unknowns and obtain specific approval for new high residual risk.
Reassess GOV-001 before opening the project. For source publication and
contribution intake, follow the separate decisions in [Governance](../../GOVERNANCE.md).
Official executable distribution still requires legal clearance and an explicit
release decision. Registry publication also requires approval of that channel.

## Compilation check

Decided in [ADR-030](../adr/DECISION-REGISTER.md), not implemented yet. A new `setup check` command will
run the Angular build of the project, so that a person can compare it before and after a change. It is the
only command that executes anything from a project. `detect`, `audit`, `plan`, `report` and the other
`setup` commands keep executing nothing.

Its limits:

- Only in a directory marked as a disposable copy, at a terminal, after a question. Refused in CI. The
  marker is a file and CI is recognized by environment variables, so both stop accidents and neither is a
  boundary: EFT does not check that the directory is a copy, and a project can ship the marker.
- Only `ng build` as installed in the project. No script of `package.json` is run and nothing is installed.
- A time limit ends a build that does not finish.
- A build that fails after a change is reported. The person fixes the code or runs `setup restore`.

What it cannot do: the Angular CLI, its builders, plugins and configuration are project code and run with
the rights of the caller. There is no isolation. They can:

- read and change anything that person can, including SSH keys, tokens, environment variables, other
  directories and the original project the copy was made from;
- read, change or delete the EFT record folder, which holds the original files. After a check, the record
  and `setup restore` are only as trustworthy as the project;
- open connections and start processes, which can go on after the build and past the time limit.

`setup restore` puts back only the files EFT wrote. Whatever the build created or changed stays. Run the
check only on a project whose build you would run yourself.

The product owner approved this residual risk on 2026-12-29. It is an exception, for this command alone, to
the rules above that block delivery, for what the build of the project does.

## Physical read protocol

Reject symbolic root components including those before parent traversal.
Before enumeration and after closing the directory compare physical location,
device, inode, mode, links, size and nanosecond change and modification times.
Reject detected root changes, mark unreadable descendants incomplete. Check
regular single-link files with the same metadata using bigint stats before
open and twice on the descriptor and path, bracketing bounded reads. Verify
the opened path via /proc/self/fd each time. Reject an unverifiable read.
Nonblocking and no-follow flags supplement the type check. Never probe the
contents of known special objects. Exclude internal links as well as external
links, including linked pnpm installations. Keep lock and declaration facts
separate from installed versions.

These comparisons detect persistent substitutions and observable changes.
They do not prevent all opens between checks, detect a swap restored between
observations, establish the origin of a bind mount or freeze an ancestor.
Use a quiescent local tree. Changes following a completed read cannot update
the immutable conclusions derived from that inventory. There is no second
physical lookup when rendering or recomputing a plan.

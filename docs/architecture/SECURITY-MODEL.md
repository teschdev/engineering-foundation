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

Decided in [ADR-030](../adr/DECISION-REGISTER.md). `setup check`, experimental, runs the Angular build of
the project inside an isolated sandbox, on a temporary copy of the project. When EFT has changes in the project,
it builds twice, without them and with them, taking the originals from the record. If a file EFT changed
was edited since, it builds only the project as it is. The record keeps only the
project names and whether each build passed, or why it was not run. It is the only command that executes anything from a project. `detect`, `audit`, `plan`,
`report` and the other `setup` commands keep executing nothing.

The sandbox is [bubblewrap](https://github.com/containers/bubblewrap), from the Linux distribution. Each
rule below is required, and the implementation needs a test that fails without it.

### Why bubblewrap, and what was not chosen

bubblewrap starts without a service and without administrator rights once installed, is packaged by the
distributions, and does only what its arguments say. The alternatives were weighed again on 2026-12-30,
when Ubuntu 24.04 turned out not to let it start:

| Alternative | Why not |
|---|---|
| Docker | Needs a service with administrator rights, and whoever can use it has them in practice |
| Podman without root | Relies on the user namespaces that Ubuntu restricts; not tried there |
| A virtual machine | Isolates more, and is far heavier to install and keep |
| Run without isolation where it cannot start | Rejected by ADR-030 |

The Product Owner kept bubblewrap, with the restriction of Ubuntu 24.04 left to the person's administrator
and documented. Another kind of sandbox would be a milestone of its own.

Starting it:

- `bwrap`, and the programs used to install it, are run from fixed system paths, never found through
  `PATH`: a project can put its own `bwrap` there.
- It is started with an empty environment. Clearing only the build's environment leaves the person's
  variables readable inside the sandbox.
- The check is refused when EFT runs as root. The sandbox drops every capability, has its own user,
  network, process and IPC namespaces, cannot make further user namespaces, and starts a new terminal
  session.
- Files left open by whoever called EFT are not passed on to it.
- A system call filter refuses the kernel keyring calls through every call interface of the machine,
  including the 32-bit ones, and `/proc/keys` is hidden. It exists for x86-64 and arm64; elsewhere nothing
  is built.

What the build sees:

- A temporary copy of the project, the system's `/usr` and the Node executable, the last two read-only,
  and an empty home. It does not see the person's files, the original directory or the EFT record. A Node
  installed outside `/usr` exposes nothing else, since its installation can hold registry tokens. The
  `npmrc` files of Node and npm in their usual places under `/usr` are hidden.
- A new copy is made for each run and thrown away. Making it never follows a symbolic link and never hard
  links to the original; special files, links that lead outside the project, and a project larger than
  4 GiB or 500,000 entries once copied, stop the check.
- No network. Input is empty, and output goes through pipes, never to the terminal.

What EFT does with it:

- Only `ng build`, with the Angular CLI installed in the project, is run: once for each project of
  `angular.json` that has a build target, libraries included, by name, with
  `--configuration=production` when it has one, and otherwise as its default. Projects with no build
  target are named as not built. Each is built in its own copy, so one that imports a library of the
  workspace uses the built files the library has in the folder. A name that would read as an option is
  not passed, and an `angular.json` that is a link or over 1 MiB is not read, so nothing is checked. In the
  copy, `angular.json` is changed so that it does not download fonts. No script of `package.json`, and nothing is installed
  in the project.
- The build's output is capped, treated as untrusted text and not written raw to the terminal. EFT reads
  nothing from the copy after the build.
- A time limit ends the sandbox and every process in it.
- Where a systemd user session is running, the build is in a control group of its own, made by
  `systemd-run`, with at most half of the machine's memory, or 2 GiB if that is more, no swap, and 1024
  processes and threads. EFT reads all three back before it promises the limit. Elsewhere it says, before
  asking, that the build is not limited. On a machine with little memory, 2 GiB protects little.
- The copy is deleted afterwards, whatever the build made of it. If it cannot be, the person is told
  where it is.

There is no fallback without isolation. If bubblewrap is missing, the command says so, shows the command
that installs it and runs it only after a yes, at a terminal and never in CI. If the sandbox cannot start,
nothing is built and the answer is that it could not be checked.

What remains:

- The answer is only as trustworthy as the project: its build decides how it ends, and can behave
  differently after a change.
- A fault in bubblewrap or in the kernel could let the build out.
- Processors and disk are not limited. Without a systemd user session, as in many containers, neither are
  memory and processes: a hostile build can then exhaust the machine while it runs.
- A build that needs more than the limit fails. It can be answered as not building, or as stopped by the
  changes when only the stricter build goes over, so the answer names the limit.
- The build can read everything in the copy, including secrets kept in the project, and whatever else is
  under `/usr`, such as programs installed in `/usr/local` and their settings.
- Installing bubblewrap changes the system and usually needs administrator rights.
- bubblewrap 0.8 or later is needed. With an older one, such as the 0.6 of Ubuntu 22.04 and of RHEL 9, the
  sandbox does not start, and the answer says so.
- Where AppArmor restricts user namespaces, as on Ubuntu 24.04, the sandbox does not start and the answer
  says so. An administrator can allow it with the `bwrap-userns-restrict` profile that Ubuntu ships, which
  lets any local program get a user namespace through `/usr/bin/bwrap`, without privileges inside it. That
  weakens the protection of the system. The README says how to do and undo it. EFT never changes it.
- Interrupted with Ctrl-C or asked to end, EFT ends the build and deletes the copy. Killed outright, it
  leaves the copy in the temporary directory.
- Fonts are not inlined, so what only that step would report is not seen. With a builder that is not
  Angular's, the file is left as it is, and a build that downloads fonts fails.
- A build that needs the network, or files outside the project, such as packages linked from a shared
  store, fails here whatever it does on the person's machine. A build the system ends, for instance for
  lack of memory, is answered as not checked.

A trial on Linux 6.18, x86-64, built a new Angular 21 project with these flags as an unprivileged user,
and reported a template error after `strictTemplates`. Probes, as root and as an unprivileged user, showed
no capability, no variable of the host, refused keyring calls and no remount of a read-only directory. Another probe
could not reach a record folder or a home outside the copy, or the network, and its detached process did
not survive. Not tried: the copy
rules, hiding `/proc/keys` and `npmrc` with the whole set of flags, the 32-bit call interfaces,
distributions that restrict user namespaces, and arm64.

The product owner approved running the build isolated, and installing bubblewrap after a yes, on
2026-12-30, after rejecting a build without isolation.

## Writing in the repository

[The threats and controls](WRITING.md#threats) of writing and installing in a real repository were designed in
M19 and built in M20. [Safe apply](SAFE-APPLY.md) describes what runs, installing a package included.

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

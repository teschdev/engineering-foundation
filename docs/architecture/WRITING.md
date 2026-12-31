<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Writing in a repository (M19 design)

**Status: accepted design, built in two steps.** M20A builds writing in a Git repository, creating and editing
files, undo and shared configuration. Installation waits for M20B. [Safe apply](SAFE-APPLY.md) describes what
runs today.

## What the Product Owner decided

- EFT writes in the real repository, on the current branch, with or without uncommitted changes.
- It never commits, stashes, switches or creates a branch.
- It refuses a directory that is not inside a Git repository, so that there is always a way to review.
- It requires the tools a rule needs and recommends the rule. Whoever answers for the application accepts each
  one or not.
- Packages are installed only after a yes, without install scripts.
- When a tool that is needed is missing, EFT installs it if the person accepts. If not, EFT still works, with
  less.
- Linux first. macOS, and perhaps Windows, may be needed later.

## Units, operations and consent

A **unit** is what a person accepts or refuses: one rule with everything it needs, such as a package, a
configuration file and one import line. A unit holds operations from a closed list:

| Operation | Limit |
|---|---|
| Create a file | Only where nothing exists, from a template that is part of EFT |
| Edit JSON | Add a member or an array item, or replace one value the plan names. Comments and other bytes stay |
| Add an import to a flat ESLint configuration | Only for layouts EFT recognizes. Otherwise it shows the lines for a person to paste |
| Add a development dependency | Exact version, through the lockfile |

There is no move, rename or rewrite of a whole file, and no delete except undo removing a file EFT created. Configuration written as code is never
executed or restructured: rules live in a file EFT creates, and the project file gains one line that
loads it.

Consent keeps the rules of [safe apply](SAFE-APPLY.md#consent): interactive, in memory, single use, one unit
at a time, never in CI. A unit that installs asks twice. The first yes allows contacting the registries, which
are named, with the list of dependencies. The second comes after resolution and shows each file's difference
and every package that will be added, changed or removed. It is bound to the digests of the resolved files and
of every input. Nothing is resolved again after it. A unit without packages asks once, and is derived again
from the files before writing.

## Git

EFT requires a plausible repository at the directory or above it: a `.git` directory with a `HEAD`, or a
`.git` file that points to one. The search stops below the home directory, so that a repository of personal
files does not count. The consent names the repository's root. **EFT does not run `git`** on the project:
repository configuration can name programs to execute. So it does not know which files are uncommitted or
ignored, and says so: a change in an ignored path will not show in `git diff`. It shows its own differences and
compares every file with what it read.

## Order, failure and undo

Units are applied one at a time. In a unit: manifest and lockfile, then installation, then created and edited
files, with the line that loads new configuration last, so that a stop part way leaves no configuration that
asks for a package that is not there. The record, outside the project, holds each original and intended
content before the change, and that an installation started and finished. The first failure stops the unit,
and the report says what was done. There is no transaction and no automatic rollback.

A person undoes a unit, newest first, and inside it in reverse order. A file is written back only if it holds
what EFT wrote, or what an interrupted write leaves. A file EFT created is removed only if its content is what
EFT wrote, or the beginning of it when the creation was interrupted. For packages, the manifest and lockfile are
put back **first**, then installation runs offline with the same controls, and their digests are checked. It
needs the earlier versions of every package the unit changed or removed, so EFT downloads them before it
changes anything and keeps them with the record. The contents of `node_modules` are not restored byte for byte,
and EFT says so before consent.

The current writer is not enough for this: it creates files readable only by their owner, makes no directory,
removes nothing and its record has no entry for a created file or an installation. M20 extends the writer and
defines a new record format.

## Installation

This changes [ADR-029](../adr/DECISION-REGISTER.md). Turning install scripts off is **not** enough to stop code
from running: npm runs the program named by its `git` setting, from the project's or a dependency's
configuration, when something is fetched from Git. So installation is fenced by more than one control.

**Refused, with instructions for a person,** when any of these holds:

- the project uses pnpm or Yarn, which can execute code from the project during installation;
- there is no `package-lock.json`, or it disagrees with the manifests or with what is installed;
- any dependency, direct or not, comes from Git or from a URL outside the named registries;
- `node_modules` holds links or packages the lockfile does not name, or packages are patched after installation;
- an installed package with an install script would be installed again;
- a registry needs a credential, or no sandbox can start.

**Steps,** with an npm that EFT knows the version of, never one found through the project's path, an environment
EFT sets and two separate empty files as the person's and the global configuration. npm always reads the
project's `.npmrc`, so where a sandbox sees one, an empty file is mounted over it, and a link there is
refused. Where there is none, nothing is mounted, because the mount point would be left in the project; its
absence is checked again just before npm starts. Only
`registry` lines and `legacy-peer-deps` are carried over, and the consent names them. Git is turned off
(`--allow-git=none`) and the flags that change what an installation does are given explicitly: `--ignore-scripts`, `--include=dev`,
`--package-lock=true`, `--global=false`, `--dry-run=false`.

1. After the first consent, copy to an empty directory every manifest the workspace globs and `file:` or
   `link:` targets name, and the lockfile.
2. In a sandbox with network, run a full install there, without scripts, into a cache made for this run:
   updating the lockfile alone downloads no package. The dependency goes to the workspace the unit names. The
   earlier versions of changed and removed packages are downloaded too. Packages used only in development may
   be added or changed, and each is listed. **A unit that changes the version of a production dependency is
   refused.**
3. Show the differences and the package changes, and ask for the second consent.
4. Write the manifest and lockfile through the writer.
5. In a sandbox **without network**, with only the project writable and no home directory, install offline
   from that cache.
6. Check that manifests and lockfile still have the digests that were consented and that the packages are
   there. Anything else is reported as a failure.

`npm ci` is not used: it deletes `node_modules` and leaves existing packages without the results of their own
install scripts. A package that needs an install script to work cannot be part of a unit.

This sandbox does not exist yet: the compilation check has no network, no npm and no system certificates. With
network, a sandbox also reaches services on this machine, local sockets and cloud metadata addresses. Proxies
and private certificate authorities are not supported at first. Where the sandbox cannot start, as on Ubuntu
24.04 without the change it needs, installation is refused.

## Missing tools

This holds for a package a rule needs and for a system tool EFT needs, such as bubblewrap. EFT names the
tool, what needs it, the command it would run and what changes, and installs it only after a yes, at a
terminal and never in CI, as [the compilation check](SECURITY-MODEL.md#compilation-check) does today. A
system tool changes the machine, not the repository, so it has its own consent, and undoing a unit does not
remove it.

**A no is not an error.** EFT keeps doing everything that does not depend on the tool, and lists what is
unavailable and why. In the report, a rule without its tool is "not applied", never "met".

| Without | What stays | What is not available |
|---|---|---|
| A rule's package | Assessment, plan, the other rules | That rule |
| bubblewrap, or a sandbox that cannot start | Assessment, plan, settings and files | Installing packages and `setup check`; EFT shows the commands for a person to run |

Where EFT cannot install safely, as in the refusals above, the same applies: it says what to do by hand.

## Shared configuration

A file that several applications use, as the root `tsconfig.json` of an Angular CLI workspace, can be changed
when every project that uses it is known. The preview lists them, and `setup check` builds all of them. When
one cannot be read, the file stays with a person, as today.

## Platforms

The writer's platform needs are kept behind one interface: open without following links, detect mounts, create
without overwriting, verify owner and permissions, and flush to disk. Only Linux on ext4 implements it. macOS
and Windows each need their own implementation and qualification, with no fallback that compares path text.
Planning, previews, templates and the record format must not depend on Linux.

## Threats

| Threat | Control | What remains |
|---|---|---|
| A malicious or mistaken package | Exact versions, every package change shown before, no install scripts, lockfile integrity | The package's code runs when the person runs the tool |
| Configuration that names a program to run during installation | Git off, no configuration file of the project or of a person, a known npm, no network and no home while installing | A flaw in npm itself, inside the sandbox |
| The project chooses the registry | Registries are named in the first consent | A person can accept a hostile one |
| Project code configuration | EFT never executes or restructures it | The person's own tools execute it, as before |
| Another program writes while EFT does | Compare before writing, lock, report uncertainty | An edit at that instant can be lost, as today |
| Crafted links or mounts | The checks of the current writer, extended to creation and removal | A process moving directories between check and write |
| Network during resolution | No files of the person, no environment | Services on this machine and local sockets are reachable |
| A weakened rule after it was applied | Out of scope here | M21, governance protection |

## What M20 has to prove

Each with a test that fails when the control is removed:

1. A stop at every step leaves a state that the report names and undo handles.
2. A full disk and a killed process during creation, edit and installation.
3. A file edited or created by someone else is never overwritten or removed.
4. Uncommitted changes outside the named files stay byte for byte.
5. Outside a Git repository nothing is written, and no `git` process is ever started.
6. No script of any package or of the project, and no program named by any configuration, runs during
   resolution or installation, including from a dependency that comes from Git.
7. After a unit, the project that built before still builds.
8. Undo returns every file it wrote or created to its earlier state, checked by digest, and no package the
   unit added stays in `node_modules`, without network.
9. A project with links, extra packages, patches or no lockfile is refused and nothing changes.
10. A workspace keeps every entry of its lockfile.
11. A project without `.npmrc` gains no file from the sandbox.
12. After a no, nothing is installed, the rest still works and no rule is reported as met without its tool.

## Open for M20

Where the record lives by default, how a unit is named across runs, and which ESLint layouts are recognized.

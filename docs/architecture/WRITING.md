<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Writing in a repository (M19 design)

**Status: proposed design. Nothing here is implemented.** [Safe apply](SAFE-APPLY.md) describes what runs
today: one setting, in an existing file, in a directory marked as a disposable copy. M20 builds this design.

## What the Product Owner decided

- EFT writes in the real repository, on the current branch, with or without uncommitted changes.
- It never commits, stashes, switches or creates a branch.
- It refuses a directory that is not inside a Git repository, so that there is always a way to review.
- It requires the tools a rule needs and recommends the rule. Whoever answers for the application accepts each
  one or not.
- Packages are installed only after a yes, without install scripts.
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

There is no delete, move, rename or rewrite of a whole file. Configuration written as code is never
executed or restructured: rules live in a file EFT creates, and the project file gains one line that
loads it.

Before asking, EFT shows each file's difference and each package with its version. Consent keeps the rules of
[safe apply](SAFE-APPLY.md#consent): interactive, in memory, single use, one unit at a time, never in CI.
The plan is derived again from the files before anything is written.

## Git

EFT only checks that a `.git` entry exists at the directory or above it. **It does not run `git`** on the
project: repository configuration can name programs to execute. So EFT does not know which files are
uncommitted. It shows its own differences and compares every file with what it read.

## Order, failure and undo

Units are applied one at a time. In a unit: manifest and lockfile, then installation, then created and edited
files, with the line that loads new configuration last, so that a stop part way leaves no configuration that
asks for a package that is not there. The record, outside the project, holds each original and intended
content before the change. The first failure stops the unit, and the report says what was done. There is no
transaction and no automatic rollback.

A person undoes a unit, newest first. A file is written back only if it holds what EFT wrote, or what an
interrupted write leaves. A file EFT created is removed only if its content is exactly what EFT wrote. For
packages, the manifest and lockfile are put back and installation runs again; the contents of `node_modules`
are not restored byte for byte, and EFT says so before consent.

## Installation

This changes [ADR-029](../adr/DECISION-REGISTER.md). npm comes first. Projects on pnpm or Yarn are told what
to install by hand until each is qualified: both can execute code from the project during installation.

1. EFT copies the manifests and lockfile to an empty directory, without the project's configuration files.
2. There, inside a sandbox with network and none of the person's files, `npm install --package-lock-only
   --ignore-scripts --save-exact` computes the new manifest and lockfile. Nothing is installed.
3. The differences are shown. After consent, EFT writes both files through the writer.
4. It installs from that lockfile with `--ignore-scripts`. It does not use `npm ci`, which would delete
   `node_modules` and leave existing packages without the results of their own install scripts.

Only the `registry` lines of a project's npm configuration are read, and a registry that needs a credential is
not supported at first. A package that needs an install script to work cannot be part of a unit.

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
| A malicious or mistaken package | Exact versions chosen by EFT, shown before; no install scripts; lockfile integrity | The package's code runs when the person runs the tool |
| Project configuration that executes during installation | Resolution without the project's configuration; only npm at first; no scripts | Installation in the real directory still reads it |
| Project code configuration | EFT never executes or restructures it | The person's own tools execute it, as before |
| Another program writes while EFT does | Compare before writing, lock, report uncertainty | An edit at that instant can be lost, as today |
| Crafted links or mounts | The checks of the current writer | A process moving directories between check and write |
| Network inside the sandbox | No files of the person, no environment | Services on the same machine are reachable |
| A weakened rule after it was applied | Out of scope here | M21, governance protection |

## What M20 has to prove

Each with a test that fails when the control is removed:

1. A stop at every step leaves a state that the report names and undo handles.
2. A full disk and a killed process during creation, edit and installation.
3. A file edited or created by someone else is never overwritten or removed.
4. Uncommitted changes outside the named files stay byte for byte.
5. Outside a Git repository nothing is written, and no `git` process is ever started.
6. No script of any package or of the project runs during resolution or installation.
7. After a unit, the project that built before still builds.
8. Undo returns every file to its earlier bytes.

## Open for M20

Where the record lives by default, how a unit is named across runs, and which ESLint layouts are recognized.

<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Safe apply (M12)

Only the experimental command below applies anything, and no passive path can import the writer. See the
[qualification](APPLY-QUALIFICATION.md) for what the executor can and cannot guarantee.

## The plan is derived again

A plan presented for application is only a claim. EFT reads the project again and uses the plan
it derives itself. An edited or outdated plan, or one whose content differs from this project's, is refused, and so is any change that the
assessment can see, related to the selected operations or not.

## A configuration several applications use

As the root `tsconfig.json` of an Angular CLI workspace. It is changed only when every project that uses it is
known, each has a release for which the setting means the same, and none says otherwise. The preview names
them, and `setup check` builds the applications of `angular.json`.

## The first rule

Every `eslint-disable` comment has to say why. EFT creates `eslint.eft.mjs`, or `eslint.eft.cjs` for a
CommonJS configuration as Angular generates, and adds to `eslint.config.*` the line that loads it and `...eft,`. It does so only when
the configuration does not already name `@eslint-community/eslint-plugin-eslint-comments` and
exports an array, `defineConfig(...)` of `eslint/config` or `config(...)` of `typescript-eslint`.
Otherwise it stays with a person. The new file is written beside its name and linked there, so that it is whole
or absent. EFT does not run ESLint: `verify` says the files hold the rule, not that the linter accepts them.

## Installing the plugin

When the plugin is not installed, the rule comes with it, at a version fixed in EFT, as a development
dependency of the project or of the root. A first yes allows contacting the registries, which are named. npm
then resolves on a copy of the manifests and lockfile, in a sandbox. The package changes are shown, and a second
yes writes `package.json` and `package-lock.json` and installs in a second sandbox, **without a network**, with
the project as the only folder it can write and `.git` read only. The rules and the line that loads them are
written only after that, planned again and required to be what was shown.

No install script runs and nothing is fetched from Git. npm is the one beside Node, 11.10 or later, and reads no
configuration of yours or of the project: only the `registry` lines and `legacy-peer-deps` of the project's
`.npmrc` are carried over.

EFT does not install, and says why and what to run yourself, when: there is no `package-lock.json` of version 3,
or it disagrees with the manifests or with `node_modules`; `node_modules` holds links or packages the lockfile
does not name; packages are patched; the project uses pnpm or Yarn; a dependency comes from Git or outside the
named registries; the registry needs a credential; a new package needs an install script; a production
dependency would change version; `package.json` has no name; the lockfile is one npm would write again, or one
too large for the record. Proxies and private certificate authorities are not supported, so a network
that inspects HTTPS with its own certificate cannot be installed through.

Without bubblewrap EFT offers to install it, with its own typed answer. After a no, everything that does not
need it is still applied, and the rule is listed as **not applied**, and so not met.

`restore` takes the installation out in one step, after the files that load the plugin: it puts both files back
and installs them again without a network, from the packages kept in `<record folder>.packages`, which `clean`
deletes with the record. It refuses while `node_modules` holds a package added since, which it would remove.
`node_modules` is not restored byte for byte. `setup verify` reports the files of the
rule, not the installation.

## Consent

A consent names one plan content and a selection of its operations, with their prerequisites. It exists
in memory only, in the session that granted it, and is spent by its first use, successful or not.
When a plan holds unrelated changes, each is asked about, and only the accepted ones are applied. A change
and what it needs, as a new file and the line that loads it, are one.
There is no approval of everything and no unattended mode. Who is asked, and how, belongs to the
command line (M15).

## Record

Before a change, an attempt is written to a directory outside the project that only the current
user can read: the original bytes and the bytes about to be written, then the intent, then one new file per
state change. Nothing is rewritten. An attempt with an unsettled operation,
or one that cannot be read, is reported as unresolved for a person to look at.

## Executor

It inserts one boolean into an existing JSON file, or replaces a written `false` by `true`, creates a file where
there is none, and adds two fixed lines to an ESLint configuration, in at most 16
files per run; the rest waits for the next one. A plan that replaces one says so: `setup plan --format json`
adds `replacedLine` to the change and reports schema version 1.1.0. Sizes are in [limits and budgets](../testing/SETUP-BUDGETS.md). It runs only on
Linux ext4, on a tree with no mount inside it. The project needs no Git repository.

EFT never runs `git`, and whether the project is in a repository changes nothing about what is written. What
was there before is in the record folder, which is refused inside the project and inside any Git repository, so
that originals are not committed by accident. `.git`, `.hg` and `.svn` folders are not copied for `setup check`.

Every target is opened without following links, locked and checked before the record is written,
and the record is written before the first change. Files are changed one at a time; the mount list and the path of each file are checked again before and
after. The first operation that does not end as planned stops the rest, and the
report says what was completed, failed, not started or is uncertain.

- **The file is rewritten in place.** It is never absent, and keeps its permissions, extended attributes and
  ACLs. Nothing is created beside it except the lock.
- **An edit saved into the file at that instant is lost.** The bytes are compared just before the first one
  is written, and nothing later can be noticed if it is overwritten. A program that saves by renaming a new
  file over the name keeps its file, and the attempt stays uncertain.
- **A stop during the write leaves the file half written**, with the lock. Another program reading it then
  sees that too. Remove the lock and run restore. Nothing is restored or cleaned up automatically.
- A record of a project that was deleted stays in the directory and no longer blocks anything.
- **The record can fail on a full disk.** The report says so, nothing further is started, and the
  attempt stays unresolved.
- A process that changes mounts or moves folders between a check and the write it precedes is
  outside what this guards against.

## Restoring one file

A person can put one file of an attempt back as it was, with a new single-use consent for that
file alone. The kept bytes are verified against the record. A file is written over only if it holds what that
attempt wrote, or what a write the record shows as unfinished would leave if stopped part way: the start of the
new content followed by the rest of the old. Anything else is someone's edit and is left. Only an operation
that may have changed the file can be put back: a failed or never started one cannot. The restoration is
recorded as an attempt of its own, keeps what it replaced, and is itself never put back.

Nothing is resumed or rolled back as a group. After an interruption the lock stays: a person checks
that nothing is still running, removes `<file>.eft-lock`, and then asks to restore. A file that
was never changed or that a person has since edited is only marked as settled, again with consent and without
writing. A missing file is created again, readable by its owner alone.

## Limits

- The record holds original file contents. It is not encrypted or removed automatically. `clean`
  deletes it when a person asks, as described below.
- Choosing another record directory hides earlier attempts. The lock beside the target, part of
  the executor, is what stops a second attempt.
- Containment is checked by path and by the mount list, again before each write. A process that
  moves directories between the check and the write is outside what this guards against.
- An attempt is matched to a project by its directory and by paths that contain one another. A
  project that was both copied and removed, or reached only through a mount, is not matched.
- A process that dies while writing the record leaves a folder reported as unreadable to every
  project that shares the journal, until someone removes it. `clean` leaves such a folder where it
  is.
- Case-insensitive filesystems are not covered.
- A digest detects damage, not deliberate tampering by someone with access to the record.
- Durability is requested with `fsync`. A virtual machine has its power cut while `apply` and `restore`
  write, which is [what was tried and what was not](../testing/M17B-PROOFS.md#power-loss). A drive that loses
  its own cache was not.

## Cleaning the record

`clean` takes the record folder and no directory, because the originals of a copy that was deleted
have no directory left to be named by. It lists the attempts with nothing left to do, about any
directory, and deletes them when a person types the confirmation. It does not run in CI. An attempt
that is unfinished is kept, so is the one an unfinished restoration was putting back, and so is
anything that cannot be read. What is deleted can no longer be restored or verified. The deletion is
a plain one: it does not erase the disk. Each attempt is renamed first and the folder read again, so
a restoration that started meanwhile either keeps what it restores or stops before writing. A
deletion that fails is reported, and the next `clean` tries again.

## Trying it (experimental)

From a checkout, on Linux with an ext4 disk:

```sh
corepack pnpm safe-apply plan path/to/project
corepack pnpm safe-apply apply path/to/project --record path/to/record
corepack pnpm safe-apply restore path/to/project --record path/to/record
corepack pnpm safe-apply verify path/to/project --record path/to/record
corepack pnpm safe-apply clean --record path/to/record
```

`plan` writes nothing. `apply` needs an interactive terminal and the exact confirmation it asks
for; there is no flag to skip it. Exit codes: 0 done, 1 refused with nothing changed, 2 wrong
usage, 3 something incomplete or uncertain. From the installed package the same command is
`engineering-foundation setup`; the passive commands do not load the code that writes. `restore` lists
what can be put back and asks for one by number. The [walkthrough](../SAFE-APPLY-WALKTHROUGH.md)
tries them on an example project.

## Verification (M14)

`apply` shows the result when it ends, and `verify` shows it again for the last attempt that applied
a plan. `verify` asks nothing and needs no repository. It exits 0 only when every file is recorded as
completed, holds its change and meets its policy, 3 otherwise, and 1 when there is nothing to
verify. `apply` also exits 3 when it wrote but that is not what was verified.

`apply` and `restore` refuse to run in CI (`CI` or the variable of a usual CI system), even on a
simulated terminal, and make no record there. A variable set to `false` or `0` does not count, but
any other one of them still does. This stops
an accident. It is not a boundary against someone who controls the environment.

`setup plan` and `setup verify` accept `--format json` and give one line in the shape of
[urn:eft:setup:v1](../../schemas/v1/setup.schema.json). A refusal goes to stderr and leaves stdout
empty. Exit codes are the same as without it. `apply` and `restore` ask a person and have no JSON.

`apply` keeps, with the attempt, what the project looked like before. `verify` reads it again and
answers three things apart, for each file: whether it holds what was written, whether the policy the
change was meant to meet is now met (inheritance included), and what else the passive audit decides
differently. "unknown" means reading was not enough. Nothing is written or run, so it never says
that the project builds or that its tests pass. The earlier state is written last, so that it
takes no room the record of the change needs, and `restore` drops it before writing its own
record, to give the room back. An attempt without it, interrupted or out of space, still says
what each file holds, and "unknown" for the rest.

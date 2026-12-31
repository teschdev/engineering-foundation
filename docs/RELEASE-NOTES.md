# Foundation Assessment · Community Edition 0.3.0

Source candidate for local validation. No person has reviewed the code: the reviews were made by an AI model, Claude. Publication on a registry waits for a professional legal opinion. Use the revision, tree and archive digest recorded in the candidate record. No official release has been approved. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Added

- **Experimental** `setup check`: says whether an Angular project still builds with the changes EFT made. It asks for a typed confirmation, then runs `ng build` for each project of the workspace that has a build target, without downloading fonts, on a temporary copy of a disposable copy, inside [bubblewrap](https://github.com/containers/bubblewrap) 0.8 or later, with no network and none of the person's files. If bubblewrap is missing, it shows the install command and runs it only after a yes, never in CI. Where the sandbox cannot start, it says why.

## Changed

The commands of 0.2.0 keep their options, exit codes and formats. `apply` and `restore` do the same as before. The record folder can now also keep what `check` answered.

## Security

`setup check` is the only command that runs code of a project. `detect`, `audit`, `plan`, `report` and the other `setup` commands still run none. See the [rules and what remains](architecture/SECURITY-MODEL.md#compilation-check): memory and processes are limited only where a systemd user session is running, and processors and disk are not limited. The record folder is still not encrypted.

## Known limitations

`setup` is experimental. A file is written in place: an edit another program saves at that instant is lost, and a stop during the write leaves the file half written until its `.eft-lock` file is removed and `restore` runs. `check` needs bubblewrap 0.8 or later, which Ubuntu 22.04 and RHEL 9 do not ship, and on Ubuntu 24.04 it needs an administrator to loosen a protection of the system. It says whether the build works inside the sandbox, with no network and with limited memory where a limit applies, so a build that works on your machine can fail there; it does not say whether the application behaves the same.

[What was tried and what was not](testing/M17B-PROOFS.md): the tests of `check` passed on Ubuntu 26.04, in privileged containers of Fedora, Debian and AlmaLinux 10 and in virtual machines of Fedora 45 and AlmaLinux 10. Those tests build with a stand-in for Angular: real Angular builds are recorded only in the [M17A trials](testing/M17A-TRIALS.md), made before several projects and the limit were added. Power loss was simulated in a virtual machine while `apply` and `restore` write. A drive that loses its own cache, a real computer, RHEL itself and file systems other than ext4 for writing were not tried. Native Windows and macOS are unsupported. The limitations listed for 0.1.0 still apply, except that changes can now be made through `setup`.

## Compatibility

Preserve CLI options, exit codes, stream separation, v1 contracts and schemas, capability and policy identifiers and supported public interfaces. Incompatible changes require an explicit owner decision, migration guidance and a deprecation plan.

# 0.2.0

Source candidate for local validation. Use the revision, tree and archive digest recorded in the candidate record. No official release has been approved. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Added

- [Maturity report](MATURITY-REPORT.md): `report` summarizes an audit of the whole workspace on one page, with what to do next.
- Projects of other ecosystems (.NET, Go, JVM, PHP, Python, Ruby and Rust) are recognized by their manifests. The manifests are not opened and no control is specific to these languages.
- **Experimental** [safe apply](architecture/SAFE-APPLY.md): `setup plan`, `apply`, `verify`, `restore` and `clean`. It adds `strict` (TypeScript 5) or `strictTemplates` (Angular 17 to 21) to a disposable copy on Linux ext4, after a typed confirmation. `setup plan` and `setup verify` have their own JSON format, `urn:eft:setup:v1`. `setup` exits 0 when done, 1 when refused with nothing changed, 2 on wrong usage and 3 when something is incomplete or uncertain, which includes a `verify` that is not met.

## Changed

Circular dependencies are now answered on projects that import packages, so `audit` results can differ from 0.1.0 on the same tree. `detect`, `audit` and `plan` also list the projects and technologies of other ecosystems, so a tree that was not recognized can now be a workspace, with the limitation `ecosystem-project-limit` when there are too many. Directories such as `vendor`, `target`, `bin`, `obj`, `venv`, `.venv` and `.gradle` beside a matching manifest, and Python tool caches anywhere, are no longer read, JavaScript and TypeScript files inside them included. The report format, `urn:eft:report:v1`, and the Community policy version, 0.1.0, are unchanged.

## Security

`detect`, `audit`, `plan`, `report` and `setup plan` write nothing to the project, and the passive commands do not load the code that changes a project. `apply` and `restore` change files only in a directory marked as a disposable copy, and keep their record in the folder given, outside it. `apply`, `restore` and `clean` ask a person and refuse to run in CI. The record folder keeps original files without encryption until `clean` deletes them. Target scripts and dynamic configurations stay inert.

## Known limitations

`setup` is experimental. A file is written in place: an edit another program saves at that instant is lost, and a stop during the write leaves the file half written until its `.eft-lock` file is removed and `restore` runs. Nothing checks that the project still compiles after a change. Power loss, other kernels and other filesystems were not exercised. Native Windows and macOS are unsupported. The limitations listed for 0.1.0 still apply, except that changes can now be made through `setup`.

## Compatibility

Preserve CLI options, exit codes, stream separation, v1 contracts and schemas, capability and policy identifiers and supported public interfaces. Incompatible changes require an explicit owner decision, migration guidance and a deprecation plan.

# 0.1.0

Source candidate for local validation. Use the revision, tree and archive digest recorded in the candidate PR. No official release has been approved. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Added

- [Detect, audit and plan](architecture/CLI.md) for passive inspection of JavaScript, TypeScript and Angular workspaces, including multiple projects. Begin with the [local installation guide](../README.md#first-inspection).
- [Sixteen capabilities](architecture/PASSIVE-ASSESSMENT.md) across architecture, quality, verification and documentation. [Community 0.1.0](architecture/POLICY-PLANNING.md) turns scoped evidence into decisions, gaps and descriptive recommendations.
- Human reports for review and JSON v1 for automation. The [seven assessment dimensions](specifications/CAPABILITY-SPECIFICATION.md) keep uncertainty, historical evidence and actual enforcement distinct.

## Changed

The first consolidated candidate identifies a private 0.1.0 archive by digest. Package checks now verify executable mode, metadata and direct bundled versions. The CLI contract is unchanged from M6.

## Fixed

Pre-release hardening restored support for inert YAML core tags and aligned partial report validation with global limitations, including filtered audits. See the [regression tests](../tests/m7/).

## Security

Use a stable Linux tree with readable procfs and a trusted Node installation. Target scripts and dynamic configurations stay inert. Keep output private, including names and relative paths. Review the [trust model](architecture/SECURITY-MODEL.md) before inspecting unfamiliar content.

## Known limitations

The [tested samples](testing/COMPATIBILITY-MATRIX.md) cover selected Angular 17–21 combinations. They do not establish universal compatibility. Native Windows and macOS inspection is unsupported. Links, incomplete version information, dynamic settings and bounded static analysis can produce partial results. No hard resource isolation, snapshot guarantee or complete secret detection. A past check cannot establish current branch protection. No automated remediation or compliance gate.

For help, see [troubleshooting](architecture/CLI.md#troubleshooting). Report the candidate digest, platform, Node version, command, exit status and sanitized diagnostic through the authorized project channel. Avoid sharing raw reports or target sources. Contract changes require explicit review. No support SLA is implied.

## Since 0.3.0, not released

- **Changed, experimental writer:** `setup apply`, `restore` and `check` now work on the project as it is, with
  or without Git. The `.eft-disposable-copy` file means nothing any more: any project can be written to, after
  the typed confirmation. The record folder has to be outside the project and any Git repository. `check`
  leaves `.git`, `.hg` and `.svn` out of the copy it builds. The notes above describe 0.3.0.
- A `tsconfig.json` that several applications use, as at the root of an Angular workspace, can be changed when
  all of them are known. The preview names them.
- **Experimental:** a first ESLint rule, a reason on every `eslint-disable`, added to a flat configuration. Unrelated changes are accepted one by one. `setup plan --format json` lists new
  files and added lines under `files`, as schema version 1.2.0.
- **Experimental:** the plugin of that rule is installed with npm when it is missing, after two typed answers,
  without install scripts and, once resolved, without a network. `restore` takes it out offline.
  `setup plan --format json` lists it under `dependencies`, as schema version 1.3.0. Without bubblewrap, `apply`
  offers to install it, and otherwise lists the rule as not applied.

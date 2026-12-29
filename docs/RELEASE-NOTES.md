# Foundation Assessment · Community Edition 0.2.0

Source candidate for local validation. Use the revision, tree and archive digest recorded in the candidate record. No official release has been approved. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Added

- [Maturity report](MATURITY-REPORT.md): `report` summarizes an audit on one page per project, with what to do next.
- Projects of other ecosystems (.NET, Go, JVM, PHP, Python, Ruby and Rust) are recognized by their manifests. The manifests are not opened and no control is specific to these languages.
- **Experimental** [safe apply](architecture/SAFE-APPLY.md): `setup plan`, `apply`, `verify`, `restore` and `clean`. It adds `strict` (TypeScript 5) or `strictTemplates` (Angular 17 to 21) to a disposable copy on Linux ext4, after a typed confirmation. `setup plan` and `setup verify` have their own JSON format, `urn:eft:setup:v1`.

## Changed

Circular dependencies are now answered on projects that import packages, so `audit` results can differ from 0.1.0 on the same tree. The report format, `urn:eft:report:v1`, and the Community policy version, 0.1.0, are unchanged.

## Security

`detect`, `audit`, `plan`, `report` and `setup plan` write nothing to the project, and the passive commands do not load the code that writes. `apply` and `restore` write only into a directory marked as a disposable copy. `apply`, `restore` and `clean` ask a person and refuse to run in CI. The record folder keeps original files without encryption until `clean` deletes them. Target scripts and dynamic configurations stay inert.

## Known limitations

`setup` is experimental. A file is written in place: an edit another program saves at that instant is lost, and a stop during the write leaves the file half written until `restore`. Nothing checks that the project still compiles after a change. Power loss, other kernels and other filesystems were not exercised. Native Windows and macOS are unsupported. The limitations listed for 0.1.0 still apply, except that changes can now be made through `setup`.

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

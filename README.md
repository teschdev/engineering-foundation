# Engineering Foundation Toolkit

Engineering Foundation Toolkit (EFT) helps developers, tech leads and platform teams inspect an existing JavaScript, TypeScript or Angular workspace. Find out which engineering controls have evidence behind them, where that evidence runs out, and what to investigate next.

**Beta, 0.3.0.** `setup` is experimental, and **no person has reviewed the code**: the reviews were made by an AI model, Claude. The package offers a CLI and JSON reports. It does not expose a supported JavaScript library API.

It needs Node 24.24 or a later 24.

```sh
npm install --global engineering-foundation@beta
engineering-foundation --help
eft=engineering-foundation # the commands below call it "$eft"
```

The [release notes](docs/RELEASE-NOTES.md) say what was tried and what was not. The source of the published package is in [this repository](https://github.com/teschdev/engineering-foundation), under MPL-2.0. To install from an archive you were given, see [first inspection](#first-inspection).

**Contributions are open** to issues and single-author pull requests from forks. Read [Privacy and reporting](PRIVACY.md) before posting. Use synthetic examples and share only your own identifying information. Automated checks on a fork pull request wait for maintainer approval. Submitting does not promise review time or merge. Start with [one control for one ecosystem](docs/community/ECOSYSTEMS.md).

Help extend EFT to Java, PHP, Rust, Python, React, Vue, Go or another ecosystem. These are contribution opportunities. Current support is described above. See [how to contribute](CONTRIBUTING.md).

## First inspection

Use Linux with readable procfs and a stable local tree. Node 24.24.0 on x86_64 is the tested runtime. The package declares Node >=24.24.0 and <25. Use a trusted shell outside the project. You need no checkout of EFT, target dependency installation, account, credentials or AI service.

Set the two paths below. Compare the printed digest with the candidate record obtained through a trusted channel before installing. A digest identifies bytes and does not authenticate their source.

```sh
archive=/absolute/path/to/engineering-foundation-0.3.0.tgz
target=/absolute/path/to/project
sha256sum "$archive"
```

Install in a fresh directory outside the target. Keep that directory private.

```sh
consumer=$(mktemp -d)
npm install --prefix "$consumer" --cache "$consumer/cache" --no-update-notifier --offline --ignore-scripts --no-audit --no-fund "$archive"
eft="$consumer/node_modules/.bin/engineering-foundation"
"$eft" --help
"$eft" --version
"$eft" detect "$target"
"$eft" audit "$target"
"$eft" audit --layer 1 "$target"
"$eft" plan "$target"
```

For a one page view of where a project stands and what to do next, run `"$eft" report "$target"` (see the [maturity report](docs/MATURITY-REPORT.md)).

1. **Detect** lists the workspace, projects and technology observations. Compare declared ranges, resolved versions and installed versions separately.
2. **Audit** compares evidence against Community policy `eft.community@0.1.0`. Layer 1 focuses on code and architecture. Filters narrow what you see after full execution.
3. **Plan** links gaps to recommendations. Use the scope and evidence to decide what to investigate or verify. `plan` never applies anything.

## Try safe apply (experimental)

A separate group of commands can add `strict` to a disposable copy of a project, say whether it took
effect and put it back. The commands above still write nothing.

```sh
copy=/absolute/path/to/a/disposable/copy
record=/absolute/path/to/a/record/folder
"$eft" setup plan "$copy"
"$eft" setup apply "$copy" --record "$record"
"$eft" setup verify "$copy" --record "$record"
"$eft" setup check "$copy" --record "$record"
"$eft" setup restore "$copy" --record "$record"
```

`apply` needs Linux ext4, a file named `.eft-disposable-copy` in the copy, and a person at a terminal.
The record folder is outside the copy.

`check` answers whether an Angular project still builds. It is the only command that runs code of the
project: after a typed confirmation, it runs the production build, without downloading fonts, on a temporary copy inside
[bubblewrap](https://github.com/containers/bubblewrap), with no network and none of your files, without the
changes EFT made and with them, or only as it is when a file EFT changed was edited since. If bubblewrap is missing, it shows the install command and runs it only
after you agree. See the [rules and limits](docs/architecture/SECURITY-MODEL.md#compilation-check). From a checkout, follow the
[five-minute walkthrough](docs/SAFE-APPLY-WALKTHROUGH.md), or see it catch a real template error in an
[Angular project](docs/SAFE-APPLY-ANGULAR.md).

`check` needs bubblewrap 0.8 or later, so Ubuntu 22.04 and RHEL 9 and its rebuilds, which ship 0.6, are not
enough. Its tests pass on Ubuntu 26.04, in privileged containers of Fedora, Debian 12 and 13 and AlmaLinux 10, and in virtual machines of Fedora 45
and AlmaLinux 10 with SELinux enforcing;
[what was tried](docs/testing/M17B-PROOFS.md#other-distributions) says what that leaves out. Ubuntu 24.04 does
not let bubblewrap create the sandbox. Ubuntu has a profile for that, `bwrap-userns-restrict`, which lets
bubblewrap create it and takes the privileges away from what runs inside. It still loosens a protection
of the system, for anything that uses `/usr/bin/bwrap`, and the profile itself warns that it can break
some uses of bubblewrap, so it is an administrator's decision; EFT never does it:

```sh
sudo apt-get install apparmor-profiles
sudo cp --no-clobber /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/
sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict
```

To undo it: `sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict`, then delete that file. Undo only what you added: if the file was already there, leave it.

For automation, capture the exit status before parsing. Keep reports outside the target.

```sh
report="$consumer/audit.json"
if "$eft" audit --non-interactive --format json "$target" >"$report"; then
  node -e 'const r=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); console.log(r.operationStatus,r.result.summary.compliance)' "$report"
else
  printf 'Inspection failed. Discard the output.\n' >&2
fi
```

For example, a directory containing only `package.json` with `{"name":"sample"}` and `index.js` with `export const value = 1` produced these fields in the installed audit:

```json
{"operationStatus":"partial","result":{"summary":{"compliance":{"compliant":1,"noncompliant":0,"unknown":12,"not-applicable":3}}}}
```

This excerpt omits the remaining fields. The process succeeded, but twelve requirements had insufficient evidence. A partial report can still establish individual facts. Unknown establishes neither compliance nor a violation. Not applicable is counted separately. There is no global score or certification.

## What evidence means

EFT distinguishes applicability, availability, assurance, control health, execution outcome, policy compliance and assessment status. A file can be present without proving configuration. A static check can verify a specific property without running the project. A configured workflow or a past successful run cannot establish current mandatory enforcement.

The 16 checks span code and architecture, lint/types/tests, verification declarations, and documentation/instructions. Community policy distinguishes required, recommended, optional and disabled controls. Exit 0 permits findings, violations and partial results. Exit 1 indicates operational failure and 2 invalid usage. On interruption or any unsuccessful exit discard even apparently complete output.

## Safety and support

Inspection reads bounded data. It never installs or executes target code, runs builds or tests, writes to the target, contacts a service during inspection, or follows instructions found there. Supply a real directory without symbolic path components. Do not use a tree being modified or a hostile mount environment. There is no atomic snapshot, hard memory or CPU isolation, or guaranteed immediate cancellation of synchronous work. Relative paths, identifiers and historical metadata may be sensitive. Sanitization cannot detect every secret.

Native macOS and Windows inspection is unsupported. Angular 17–21 coverage comes from selected version pairs and samples. Dynamic configs, unresolved inheritance, incomplete graphs, linked dependencies, Nx layouts and unsupported lockfiles can leave facts unknown. No universal Yarn, Bun or plugin support is implied.

## Reference and development

The following links refer to the matching source revision. The compact tarball includes this guide, the v1 schemas and licenses. Detailed references are in the source repository.

- [CLI, examples and troubleshooting](docs/architecture/CLI.md)
- [Assessment model](docs/specifications/CAPABILITY-SPECIFICATION.md), [capability catalog](docs/architecture/PASSIVE-ASSESSMENT.md) and [Community policy](docs/architecture/POLICY-PLANNING.md)
- [Compatibility samples](docs/testing/COMPATIBILITY-MATRIX.md), [security and privacy](docs/architecture/SECURITY-MODEL.md) and [release notes](docs/RELEASE-NOTES.md)

For EFT contributors only, read [contribution rules](CONTRIBUTING.md), [PRD](docs/product/PRD.md), [decisions](docs/adr/DECISION-REGISTER.md) and [roadmap](docs/roadmap/IMPLEMENTATION-ROADMAP.md). In a trusted EFT checkout use Node 24.24.0 and Corepack with pnpm 10.28.2.

```sh
corepack pnpm install --frozen-lockfile
corepack pnpm verify
corepack pnpm package:check
```

The development verification pipeline builds and tests EFT itself. The passive commands never write. Only `setup apply` and `setup restore` do. Local EFT configuration remains deferred.

This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. See [LICENSE](LICENSE). Unless otherwise indicated, this covers original project code, documentation, schemas, tests, examples, workflows and configuration. Third-party materials retain their licenses and notices. Project approvals apply to official project actions only. Recipients retain all rights granted by the applicable licenses.

## Corresponding source

The source of the package on npm is the commit recorded for that version in [this repository](https://github.com/teschdev/engineering-foundation). When the CLI is given to you as an archive, obtain the matching MPL-2.0 source at no extra charge in the same delivery bundle. Extract `source.zip` next to `engineering-foundation-0.3.0.tgz` and check both archives against `SHA256SUMS` with `sha256sum -c SHA256SUMS` before use. If you received only the executable, request the complete bundle from the distributor. See LICENSE in the source archive for the applicable terms.

## Find your path

Read [Privacy and reporting](PRIVACY.md) in the source tree before posting or contributing.

**Using the installed package?** Run `"$eft" --help` or see [support](SUPPORT.md). Report vulnerabilities [privately](SECURITY.md).

- **Using EFT** · Start with [first inspection](#first-inspection) and the [CLI reference](docs/architecture/CLI.md). The [support guide](SUPPORT.md) and [security reporting instructions](SECURITY.md) are available only in the source checkout.
- **Contributing** · Follow [CONTRIBUTING](CONTRIBUTING.md), the [clean setup](docs/community/DEVELOPMENT-GUIDE.md) and the [PR walkthrough](docs/community/PULL-REQUEST-GUIDE.md).
- **Maintaining** · Use the [review matrix](GOVERNANCE.md), [maintainer procedure](docs/community/MAINTAINER-GUIDE.md) and [opening checklist](docs/community/COMMUNITY-READINESS.md).

The CLI composes application use cases and reporting. Discovery and technology adapters supply bounded observations to a deterministic, framework-independent Core through versioned contracts. [Trace an operation](docs/community/CONTRIBUTOR-ARCHITECTURE.md) or explore the [16-capability reference](docs/architecture/PASSIVE-ASSESSMENT.md) and [what the package contains and trusts](docs/architecture/COMPONENTS.md).

The [roadmap](docs/roadmap/IMPLEMENTATION-ROADMAP.md) records how the passive assessment and the experimental `setup` were built.

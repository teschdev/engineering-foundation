<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M17B candidate record: 0.3.0

A private release candidate. It publishes nothing, and approving it authorizes no release, registry
publication, tag or distribution. The Product Owner decided on 30 December 2026 to wait for a professional
legal opinion before any registry publication.

## The candidate

| Item | Value |
|---|---|
| Commit | `66b1197722ab3360fb4b87deb34432afed70c618` |
| Tree | `7e245f9c5359512051b99f55c2d3586a4b1ace6d` |
| `engineering-foundation-0.3.0.tgz` | `017091e93715ef86824eb9fb2bc315a061bd03e7c4b28345a8f62c944535156a` |
| `source.zip` | `8872bbc74faeae22918e104635ab9bd182913f645feab28f3818663cbf4c75dd` |

Values are SHA-256. This record came after that commit and is not part of its `source.zip`.

## Results

Run on 30 December 2026 from a fresh clone of the commit, on Linux 6.18 with ext4, Node 24.24.0,
pnpm 10.28.2, npm 11.21.3 and git 2.43.0.

| Check | Result |
|---|---|
| `pnpm verify`, run as root | Passed, 1123 tests in 59 files. 34 tests and 1 file were skipped |
| Sandbox and `setup check` tests, run without privileges | 93 passed, 6 skipped: the memory and process limits and one test of systems where `check` cannot run |
| Archive built again from another directory and umask | Same SHA-256 |
| Installed from the archive, offline, by the package test | Passed |
| `package:check`, against [the component list](../architecture/COMPONENTS.md) | Passed, 365 files and 9 packages |
| `package:upstream` | Passed, against the registry and the lockfile |
| `pnpm audit` | No known vulnerability on that day |
| Install and build from the extracted `source.zip` | Same SHA-256 of the archive |
| CI of the commit on `main` | All 17 checks passed |

The CI checks are where the memory and process limits, the other distributions, the Fedora and AlmaLinux
virtual machines, the installation of bubblewrap and the [power loss](M17B-PROOFS.md#power-loss) simulation
ran.

## The delivery bundle

From a clone with the commit checked out and the archive built, this writes `SHA256SUMS` from the values
recorded above and fails if a file differs:

```sh
mkdir bundle
TZ=UTC git archive --format=zip -o bundle/source.zip 66b1197722ab3360fb4b87deb34432afed70c618
cp dist/engineering-foundation-0.3.0.tgz bundle/
printf '%s  %s\n' \
  017091e93715ef86824eb9fb2bc315a061bd03e7c4b28345a8f62c944535156a engineering-foundation-0.3.0.tgz \
  8872bbc74faeae22918e104635ab9bd182913f645feab28f3818663cbf4c75dd source.zip > bundle/SHA256SUMS
(cd bundle && sha256sum -c SHA256SUMS)
```

The time zone is part of `source.zip`, hence `TZ=UTC`. Another version of git may compress it differently,
with the same content and another hash.

## Not covered

- What [the M17B proofs](M17B-PROOFS.md) list as not tried, among it a drive that loses its own cache, a
  real computer and RHEL itself.
- A real Angular build since several projects and the limit were added: real builds are recorded only in
  the [M17A trials](M17A-TRIALS.md), as [the release notes](../RELEASE-NOTES.md) say.
- macOS, Windows, and writing on file systems other than ext4.
- Code of the dependencies was not reviewed line by line, and license texts were not compared with the
  declared licenses. This is not legal advice.
- The archive and `SHA256SUMS` are not signed, so they show integrity and not who built them.
- The mutation run of M16 was not repeated.
- Newer Angular or TypeScript versions get no answer (risk 9).
- `setup` stays experimental, and its record folder is not encrypted.
- No person has reviewed the code: the reviews by Claude in separate sessions are not human code review.

## Before a registry publication

A professional legal opinion, then an explicit release decision and approval of the channel, as
[Governance](../../GOVERNANCE.md#proposals-and-rights) and the
[security model](../architecture/SECURITY-MODEL.md) require. The package is marked `private`, so publishing
it needs a change and therefore another candidate.

## Decision

The product owner approves or rejects this candidate. The decision is recorded outside this file.

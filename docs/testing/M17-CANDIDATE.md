<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M17 candidate record: 0.2.0

A private release candidate. It publishes nothing, and approving it authorizes no release, registry
publication, tag or distribution.

## The candidate

| Item | Value |
|---|---|
| Commit | `a62f9beaf3bb514c4ef2491c11e71591c8ae69d8` |
| Tree | `2abb302566c19647656997b0fcaf4c8ac7ce8bec` |
| `engineering-foundation-0.2.0.tgz` | `604bf891ea79648f73c2b406ad52a94b04882cc9ea00671e10b13fb85992e156` |
| `source.zip` | `417097d2479a6061bc3dd5a68562faa3bbc4c54eb0be4438853b211701a5eda0` |

Values are SHA-256. This record came after that commit and is not part of its `source.zip`.

## Results

Run on 29 December 2026 from a fresh clone of the commit, on Linux 6.18 with ext4, Node 24.24.0,
pnpm 10.28.2, npm 11.21.3 and git 2.43.0.

| Check | Result |
|---|---|
| `pnpm verify` | Passed, 1058 tests in 57 files |
| Archive built again from another directory and umask | Same SHA-256 |
| Installed from the archive, offline: `--help`, `--version`, `detect`, `audit`, `report`, `plan` | Passed |
| Installed `setup plan`, `apply`, `verify`, `restore`, `clean`, and restore after a killed apply | Passed |
| A shipped schema or `ajv` removed from the installation | The command failed |
| `package:check`, against [the component list](../architecture/COMPONENTS.md) | Passed, 358 files and 9 packages |
| `package:upstream` | All 9 packages match the registry and the lockfile |
| `pnpm audit` | No known vulnerability on that day |
| Install and build from the extracted `source.zip` | Same SHA-256 of the archive |

## The delivery bundle

The README promises the source next to the archive. From a clone with the commit checked out and the
archive built, this writes `SHA256SUMS` from the values recorded above and fails if a file differs:

```sh
mkdir bundle
TZ=UTC git archive --format=zip -o bundle/source.zip a62f9beaf3bb514c4ef2491c11e71591c8ae69d8
cp dist/engineering-foundation-0.2.0.tgz bundle/
printf '%s  %s\n' \
  604bf891ea79648f73c2b406ad52a94b04882cc9ea00671e10b13fb85992e156 engineering-foundation-0.2.0.tgz \
  417097d2479a6061bc3dd5a68562faa3bbc4c54eb0be4438853b211701a5eda0 source.zip > bundle/SHA256SUMS
(cd bundle && sha256sum -c SHA256SUMS)
```

The time zone is part of `source.zip`, hence `TZ=UTC`. Another version of git may compress it differently,
with the same content and another hash.

## Not covered

- macOS, Windows, file systems other than ext4, other kernels, and power loss. Power loss, kernels and file
  systems are to be required again before a release (risk 6 of [M16](M16-SELF-USE.md)).
- Node, npm or pnpm versions other than those above.
- Code of the dependencies was not reviewed line by line, and license texts were not compared with the
  declared licenses. This is not legal advice.
- The archive and `SHA256SUMS` are not signed, so they show integrity and not who built them.
- The mutation run of M16 was not repeated.
- Nothing checks that a changed project still compiles (risk 12). Newer Angular or TypeScript versions get
  no answer (risk 9).
- `setup` stays experimental.
- The reviews by Claude in separate sessions are not human code review.

## Risk 7

[The trust review](../architecture/COMPONENTS.md) records what runs with the caller's rights and what limits
it. The risk remains: there is no isolation.

## Decision

The product owner approves or rejects this candidate. The decision is recorded outside this file.

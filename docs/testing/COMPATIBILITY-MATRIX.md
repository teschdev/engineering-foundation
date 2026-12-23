# M7 passive compatibility matrix

Source snapshots retrieved from GitHub on 2026-12-14 by resolved commit,
without VCS metadata or target installations. Only ordinary files were
materialized in private temporary directories. One link in is was omitted.
No third-party sources are distributed. All five root manifests declare MIT.
Review licenses independently before redistribution. Observe standalone
checkout state, with no claims about lock freshness or installed packages.

## Independent expectations and installed observations

Read package manifests, project roots, TypeScript and Angular configs before
running the installed commands. Each line reports detected projects and audit
executions. All five audit catalogs contain 16 capabilities. All audits and
plans are partial, so these are observations rather than certification.

| Source and commit | Expected and observed facts | Projects / assessments | Limits |
|---|---|---|---|
| [Angular CLI](https://github.com/angular/angular-cli/tree/db1c0256ce34b6df0dde861ccc2f194e6c532e61) 20.3.0 | pnpm 10.15.1, Angular 20.3.0 and TS 5.9.2 declarations, nested CLI examples | 8 / 128 | Project roots in samples, file ceiling and unresolved configuration. Not complete CLI workspace enumeration |
| [RealWorld](https://github.com/gothinkster/angular-realworld-example-app/tree/a7a19c511b0b25aab1d929a4c0fe6ba55aaeff5c) | One Angular app, core 21.2.12, CLI 21.2.10, TS range | 1 / 30 | bun.lock outside supported resolution. No exact TS pair from range |
| [Nx examples](https://github.com/nrwl/nx-examples/tree/5c09576c0324cddf24dab8a7ab14a81b13b2b428) | Angular 21.2.0, TS 5.9.2, Yarn 4.15.0, 16 project.json files plus manifest/config candidates | 17 / 220 | Check roots independently. Extra libs/shared/product/types candidate with its own manifest and tsconfig is not proof of Nx membership. No Yarn lock support |
| [lodash](https://github.com/lodash/lodash/tree/f299b52f39486275a9e6483b60a410e06520c538) 4.17.21 | JavaScript library, npm and Yarn locks, no TS source or Angular requirement | 1 / 24 | No dynamic configuration or script execution |
| [is](https://github.com/sindresorhus/is/tree/e9c026c611c1160eaad50da00be4e676b626018f) | TypeScript 6.0.2 declaration, no lock observed, root and test config | 2 / 38 | Test subtree recognized under discovery rules. No claim of TS 6 compiler support |

Run detect, audit and plan using --format=json --non-interactive on each
snapshot. All 15 process exits were zero with empty stderr. The tree digest
covers sorted relative names followed by NUL and the binary SHA-256 per file
or the string dir for directories. All before and after digests matched.

| Repository | SHA-256 |
|---|---|
| angular-cli | 9d4a7278e7b5e179ead0370d463ae7b1b0810cfbc87046b3868c5c243be3ec3c |
| angular-realworld-example-app | cb1c895e4e773f8ad83ef1f6a680c8e9147fb46baa9ec412e8a0ff69a1026f33 |
| nx-examples | 483a3acd8e7afcf6bde3c6e2e968a1456bcd6dbf2b8edc4a82fdc5b5c2d59e90 |
| lodash | 56e64d719c659a7c9a656c08ea56435ad5fc1ad79d760d695cd50fbfa9f4955a |
| is | 3089669737db90dfe0cf2e24ede3f93e75e8e775b40b0c176cc023caa304dfa9 |

[Representative cases](../../tests/m7/compatibility.test.ts) cover Angular
17.3, 18.2, 19.2, 20.3 and 21.0 with fixed declared TypeScript, Node and RxJS
pairs from the M4 matrix. Source context includes NgModule, standalone,
Signals, SSR metadata and zoneless settings. No claim of detecting every
feature or proving framework execution. Earlier lines have synthetic evidence
only. Angular CLI and RealWorld were selected instead of also pulling the
framework repository to cover tooling and a real app without duplicating
large source trees. M4 tests supply negative, incomplete and cross-project
oracles. The observed examples cannot establish false-positive or false-negative
rates for the wider ecosystem.

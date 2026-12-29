<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M16: use on itself and on public projects, and what stays at risk

Reading only: `audit` and `setup plan`. Nothing was written to any of these trees, and none of their code,
scripts or installers ran. Package built from `1862ee6`, Linux ext4, Node 24.24.0.

## EFT on an isolated copy of itself

`setup plan` proposes no change. One package is left to a person (`investigation-required`). `audit` exits
0 with no findings; 173 of 180 assessments are partial, mostly imports it does not resolve. The copy was
unchanged afterwards. Having nothing to apply is an accepted result of this milestone.

## Public Angular projects

Eleven were read, at their default branch in December 2026. **No automatic change was proposed for any.**
Several already had `strict` and `strictTemplates` on, and one was refused for having more than 128
projects.

| Project | Answer | Why |
|---|---|---|
| ng-matero (Angular 22, TypeScript 6) | `investigation-required` | Versions outside what `setup` supports, although both options are on |
| jira-clone-angular (Angular 20) | `manual` | Another project inherits the root `tsconfig.json`, so a change would reach both |

What this suggests, not measured further: supporting newer versions and more lockfile formats matters more
for adoption than new kinds of change. It is recorded for a later milestone.

## Risks that remain, for the owner to decide

Nothing here is accepted yet.

| # | Risk | Today | Suggested |
|---|---|---|---|
| 1 | A project near 10,000 entries is changed and then cannot be verified or planned | Documented | Accept for now |
| 2 | Extended attributes and ACLs are lost, which can widen access to the file | Said before asking | Accept while experimental |
| 3 | Another program writes over the original in place while it is set aside | No replacement can prevent it | Accept |
| 4 | A process moves folders or changes mounts between a check and the write | Outside what is guarded | Accept, keep the disposable-copy rule |
| 5 | Refusing in CI stops accidents, not someone who controls the environment | Documented | Accept |
| 6 | Power loss, other kernels and filesystems were not exercised | Linux ext4 only | Accept, revisit before a release |
| 7 | Code inside EFT itself, or a dependency, is trusted and not isolated | Lockfile and imports are checked | Accept, review at M17 |
| 8 | The record keeps original files without encryption and never removes them | Private to the user | Accept |
| 9 | A newer Angular or TypeScript gets no answer, even when the option is on | Says `investigation-required` | Plan it as its own milestone |

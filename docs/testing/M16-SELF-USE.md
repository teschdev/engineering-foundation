<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M16: use on itself and on public projects, and what stays at risk

Reading only: `audit` and `setup plan`. Nothing was written to any of these trees, and none of their code,
scripts or installers ran. Package built from `1862ee6`, Linux ext4, Node 24.24.0.

## EFT on an isolated copy of itself

`setup plan` proposes no change. One package is left to a person (`investigation-required`). `audit` exits
0 with no findings; 173 of 180 assessments are partial, mostly imports it does not resolve. The copy was
unchanged afterwards. Having nothing to apply is an accepted result of this milestone.

## Public Angular projects

Twelve were cloned in December 2026 at their default branch. **No automatic change was proposed for any.**
Every tree was still clean after both commands.

| Project | Commit | Angular, TypeScript | `setup plan` | What was observed |
|---|---|---|---|---|
| ng-matero | `bcbcf1e` | 22, 6.0 | 5 investigate | Both options on; versions outside what `setup` supports; yarn lockfile |
| QuickApp | `90d5452` | 22, 6.0 | 2 investigate | Versions outside what `setup` supports |
| jira-clone-angular | `20b50e9` | 20, 5.8 | 2 manual, 1 investigate | `e2e` inherits the root `tsconfig.json`, so a change would reach both |
| web-app | `4365585` | 20, 5.9 | 3 investigate | `strict` on; `audit` reached its total size limit |
| angular-movies | `75c4807` | 21, 5.9 | 10 investigate | `audit` reports `blocked-lock` and `file-limit` |
| angular-ngrx-nx-realworld-example-app | `bc7158d` | 21, 5.9 | 19 investigate | `strict` on |
| angular-realworld-example-app | `a7a19c5` | 21, 5.9 | 3 investigate | Both options on; bun lockfile |
| Angular-Full-Stack | `40e63f4` | 21, 5.9 | 1 investigate | Both options on |
| sakai-ng | `96d7149` | 21, 5.9 | 1 investigate | Both options on; what is left is documentation |
| angular-spotify | `57585bb` | 17, 5.4 | 88 investigate | yarn lockfile |
| angular20-e-commerce-app | `5ee91ec` | 20, 5.9 | 1 investigate | Both options on; what is left is documentation |
| angular-complete-guide-course-resources | `d16fb4b` | many | refused | More than 128 projects (`project-limit`), also for `audit` |

"Investigate" is `investigation-required`. Apart from the two cases explained above, why each item was left to
investigation was not analyzed. "On" means set in the root `tsconfig*.json` files. Versions are the major and
minor declared in `package.json`. With the yarn and bun lockfiles here, `audit` shows the resolved versions as
unknown.

What this suggests, from a small sample: supporting newer versions and more lockfile formats may matter more
for adoption than new kinds of change. It is recorded for a later milestone.

### The same project with an option turned off

In a throwaway copy of `angular20-e-commerce-app`, `strictTemplates` was removed by hand. `setup plan` then
proposed exactly one change, inserting `"strictTemplates": true` in `tsconfig.json`, and wrote nothing. It was
not applied, so whether the project compiles with it is unknown.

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
| 10 | A review noted a `.staged` file may be left after a killed apply is restored | Not reproduced | Reproduce before deciding |

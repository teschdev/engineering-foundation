<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M17A: `setup check` on real projects

Trials on 2026-12-30, Linux x86-64, Node 24.24.0, bubblewrap from the distribution, as an unprivileged
user. Dependencies were installed with lifecycle scripts off, so the only code of these projects that ran
was their build, inside the sandbox, with an empty environment and no network.

| Project | Commit | Angular | As published | Without downloading fonts |
|---|---|---|---|---|
| [ng-matero](https://github.com/ng-matero/ng-matero) | `bcbcf1e` | 22 | Failed: fonts need the network | Built |
| [angular20-e-commerce-app](https://github.com/AyushiVashisth/angular20-e-commerce-app) | `5ee91ec` | 20 | Failed: fonts need the network | Built |

The first version of `setup check` ran the production build as published, so it gave no useful answer for
either project. The development build worked, and the Product Owner first chose it. A review then showed
three setups in which it passes while production fails on types: `aot` off, another `tsConfig`, and files
swapped by configuration. The Product Owner chose the production build with only the font download off.

## Comparing before and after

| Tree | What was done | Answer |
|---|---|---|
| angular20-e-commerce-app | `strict` and `strictTemplates` removed by hand in a throwaway copy, then added back by two `setup apply` | Still builds, with and without the changes |
| A generated Angular 21 project with a string bound to a number input | Two `setup apply` | Stopped building, with the TS2322 error of the template |

ng-matero and the shop as published already have both options on, so `setup` proposed no change to them.

## What this does not show

- Two projects, both with one application. In a workspace with two, `ng build` fails without a project
  name, and `check` answers that the project does not build.
- Neither published project had a change to compare, so the comparison was seen on a copy edited for the
  trial and on a generated project.
- The installation of bubblewrap was not exercised.

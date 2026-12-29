<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Setup limits and budgets (M16)

## Limits

| What | Limit | Over the limit |
|---|---|---|
| Entries in the project | 10,000 | Nothing is read, the command refuses |
| Directory depth | 12 | The rest is not read; type settings become `investigation-required`, and `plan` does not say why |
| One file read | 1 MiB | Not read and reported |
| All files read | 8 MiB | The rest is not read and is reported |
| Projects | 128 | Refused, after folders that are projects only by a marker file are dropped |
| A file that would be changed, before and after | 256 KiB | Left to a person |
| JSON nesting of that file | 64 | Left to a person |
| Changes in one `apply` | 16 | The rest waits for the next run |

## Budgets

Each `setup` command has to end within **30 seconds** and **768 MiB** of peak memory at the sizes below.
This is a check a person runs, never a CI time gate, and nothing enforces it while the command runs.

```sh
corepack pnpm package:build
mkdir /tmp/eft-package && tar xzf dist/engineering-foundation-0.1.0.tgz -C /tmp/eft-package
node scripts/benchmark-setup.mts /tmp/eft-package/package
```

## Measured

Linux 6.18.44 x86_64 virtual machine, 4 CPUs (Intel Xeon 2.10 GHz), ext4, Node 24.24.0. Five runs, cache not flushed.
Elapsed seconds (median and slowest) and largest peak RSS. S1 is one project with 50 sources, S2 is
16 projects with 125 each, S3 is 128 projects with 74 each (near the entry limit), S4 is 16 files
just under 256 KiB to change and 3 MiB of documents beside them.

| Scenario | Command | Median s | Slowest s | MiB |
|---|---|---|---|---|
| S1 | plan / apply / verify / restore | 0.71 / 1.10 / 0.71 / 0.44 | 0.75 / 1.19 / 0.76 / 0.46 | 175 |
| S2 | plan / apply / verify / restore | 1.43 / 3.01 / 1.36 / 0.47 | 1.52 / 3.11 / 1.46 / 0.50 | 313 |
| S3 | plan / apply / verify / restore | 6.36 / 17.79 / 6.15 / 0.49 | 6.75 / 18.36 / 6.27 / 0.52 | 558 |
| S4 | plan / apply / verify / restore | 1.36 / 2.55 / 1.07 / 0.49 | 1.72 / 2.79 / 1.20 / 0.63 | 358 |

These are results of one machine. They do not show a hard memory bound.

## Near the entry limit

A changed file leaves nothing beside it: the original is in the record. While `apply` runs, each file has a
`.eft-lock` next to it, which is removed at the end unless the outcome is uncertain.

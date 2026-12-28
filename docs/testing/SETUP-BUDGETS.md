<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Setup limits and budgets (M16)

## Limits

| What | Limit | Over the limit |
|---|---|---|
| Entries in the project | 10,000 | Nothing is read, the command refuses |
| Directory depth | 12 | The rest is not read and is reported |
| One file read | 1 MiB | Not read and reported |
| All files read | 8 MiB | The rest is not read and is reported |
| Projects | 128 | Refused |
| A file that would be changed | 256 KiB | Left to a person |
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
16 projects with 125 each, S3 is 128 projects with 74 each (near the entry limit), S4 is 16 files of
256 KiB to change and 3 MiB of documents beside them.

| Scenario | Command | Median s | Slowest s | MiB |
|---|---|---|---|---|
| S1 | plan / apply / verify / restore | 0.75 / 1.11 / 0.72 / 0.46 | 0.76 / 1.16 / 0.78 / 0.50 | 181 |
| S2 | plan / apply / verify / restore | 1.46 / 3.09 / 1.38 / 0.46 | 1.50 / 3.19 / 1.42 / 0.51 | 317 |
| S3 | plan / apply / verify / restore | 5.85 / 16.08 / 5.51 / 0.45 | 6.21 / 16.98 / 5.64 / 0.46 | 576 |
| S4 | plan / apply / verify / restore | 1.18 / 2.50 / 1.00 / 0.46 | 1.24 / 2.52 / 1.02 / 0.47 | 365 |

These are results of one machine. They do not show a hard memory bound.

## Known gap near the entry limit

Each changed file leaves its original beside it, which is one more entry until a person removes it, and
they add up over all the runs. Once a project reaches more than 10,000 entries this way, the reading
stops at the limit: `apply` and `verify` answer "unknown" and exit 3, and a new `plan` is refused, even
with changes still waiting, until originals are removed. `restore` still works. A project needs one free
entry for every file that is to be changed.

<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M17A: what `setup check` withstands

`setup check` runs code of a project. These are the builds it was tried against, and what it does not
stop. The rules are in the [security model](../architecture/SECURITY-MODEL.md#compilation-check).

## Proved by test

In [`tests/setup-check-proofs.test.ts`](../../tests/setup-check-proofs.test.ts) the whole command runs,
with the real sandbox, against a file that stands in for the Angular CLI. The change to compare is
written straight into the record, as `apply` leaves it.

| A build that | What happens |
|---|---|
| lists, reads, writes or deletes in the project, the record folder or a folder under `/var/tmp`, or connects to a service of the machine | None of it works. In those three places the only new file is the answer, beside the attempt |
| never ends | It is ended at the time limit, which the test shortens; the command's is ten minutes. The answer is "could not check" and nothing is kept |
| prints terminal sequences, a great deal of text, or a copy of the verdict | Control characters are replaced, only the last 30 lines are shown, each marked, and the verdict comes last |
| leaves files behind or deletes them | The next build gets a new copy, and the project is untouched |

The sandbox itself is tested rule by rule in [`tests/sandbox.test.ts`](../../tests/sandbox.test.ts): no
variables, capabilities, network, keyring or inherited files; no process survives it; links, special
files and size are limited when copying; the copy is deleted, also after Ctrl-C. The command's questions,
refusals and comparison are in [`tests/setup-check.test.ts`](../../tests/setup-check.test.ts).

CI runs these on Linux x86-64 with bubblewrap, and requires them: there, a machine that cannot run them
fails. Elsewhere, such as for root, the tests that need the sandbox are skipped.

## Not stopped

- **The answer can be forged.** The project decides how its build ends. A test shows a build that claims
  success.
- **The machine can be exhausted.** Only time is limited, not memory, processors, disk or processes.
  Nothing here runs a fork bomb.
- **Secrets inside the project can be read** by the build, and so can what is under `/usr`. They have no
  network to leave by, but the output is shown to the person and stays in the terminal's history.
- A fault in bubblewrap or in the kernel is outside what these tests can show.
- Not tried: arm64, distributions that restrict user namespaces, and installing bubblewrap for real.

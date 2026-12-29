<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# M16: removing one protection at a time

`node scripts/mutations.mts` removes each protection below in a copy of the checkout and expects a test to
fail. It is a check a person runs, not a CI gate. `enforcement.test.ts` is left out of it, being about lint
and boundaries.

When this was first done, 37 of 62 removals broke a test, most of the others being guards of the writer that an
earlier layer also enforces. Tests were added that call them directly. The list and the table below were redone
after the corrections of M16: all 81 removals broke a test, 80 in one run and one, whose entry had to be
rewritten, on its own.

The list was chosen by hand. It covers the writing path and its consent and record, not the passive audit, and
it does not show that no other protection is untested. Two tests for the owner and group of a file replace
what the process reports about itself, and the filesystem tests need Linux with an ext4
temporary directory: elsewhere some suites are skipped and their removals show as unnoticed.

| File (under `packages/`) | Protection removed | Test file that failed |
|---|---|---|
| `core/src/boolean-insert.ts` | size limit before | `setup-limits.test.ts` |
| `core/src/boolean-insert.ts` | size limit after | `m16/insert.test.ts` |
| `core/src/boolean-insert.ts` | byte order mark | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | invalid UTF-8 | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | nesting limit | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | duplicate key | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | a member turned off | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | full template check off | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | inherited absence | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | solution file | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | shared file | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | mixed line endings | `boolean-insert.test.ts` |
| `core/src/boolean-insert.ts` | effect matches the file | `m16/insert.test.ts` |
| `core/src/change.ts` | changes per run | `setup-limits.test.ts` |
| `core/src/change.ts` | one change per file | `safe-apply-cli.test.ts` |
| `core/src/consent.ts` | consent is spent | `consent-journal.test.ts` |
| `core/src/consent.ts` | consent belongs to a plan | `consent-journal.test.ts` |
| `core/src/consent.ts` | selection is exact | `consent-journal.test.ts` |
| `core/src/consent.ts` | prerequisites | `m16/consent.test.ts` |
| `core/src/consent.ts` | restore consent is spent | `restore.test.ts` |
| `assessment/src/rederive.ts` | plan derived again | `apply.test.ts` |
| `assessment/src/rederive.ts` | presented plan is checked | `consent-journal.test.ts` |
| `infrastructure/src/journal.ts` | an unfinished attempt is not deleted | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | what a restoration needs is not deleted | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | closed again before deleting | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | a removal is not read half gone | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | only a private record is cleaned | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | a restore checks what it restores is there | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | needed is put back after the renaming | `m16/clean.test.ts` |
| `infrastructure/src/journal.ts` | only its own folders are swept | `m16/clean.test.ts` |
| `apply-cli/src/index.ts` | no cleaning in CI | `m16/clean.test.ts` |
| `apply-cli/src/index.ts` | a person cleans | `m16/clean.test.ts` |
| `apply-cli/src/index.ts` | exact answer to clean | `m16/clean.test.ts` |
| `core/src/boolean-insert.ts` | a comma needs a value before it | `m16/insert.test.ts` |
| `infrastructure/src/writer.ts` | mount inside the project | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | ext4 only | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | path without dots | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | project replaced | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | no link on the way | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | lock is exclusive | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | plain file only | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | single name | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | own file | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | own group | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | writable file | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | bytes as planned | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | checked again before writing | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | still sound before writing | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | name kept during the write | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | late write | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | nothing left over | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | creating does not overwrite | `m16/writer.test.ts` |
| `infrastructure/src/writer.ts` | folder still in place | `m16/writer.test.ts` |
| `infrastructure/src/journal.ts` | record outside the project | `consent-journal.test.ts` |
| `infrastructure/src/journal.ts` | operations per attempt | `m16/journal.test.ts` |
| `infrastructure/src/journal.ts` | size of the originals | `m16/journal.test.ts` |
| `infrastructure/src/journal.ts` | kept bytes as planned | `m16/journal.test.ts` |
| `infrastructure/src/journal.ts` | original read back | `m16/record.test.ts` |
| `infrastructure/src/journal.ts` | a state is whole or absent | `m16/journal-publish.test.ts` |
| `infrastructure/src/journal.ts` | intended bytes as planned | `m16/journal.test.ts` |
| `infrastructure/src/journal.ts` | intended read back | `m16/journal.test.ts` |
| `infrastructure/src/journal.ts` | other project | `verify.test.ts` |
| `infrastructure/src/journal.ts` | record moved | `consent-journal.test.ts` |
| `apply/src/index.ts` | disposable marker | `apply.test.ts` |
| `apply/src/index.ts` | unresolved attempt | `apply.test.ts` |
| `apply/src/index.ts` | stop after a failure | `apply.test.ts` |
| `apply/src/index.ts` | moved folder | `m16/executor.test.ts` |
| `apply/src/restore.ts` | restore needs the marker | `m16/executor.test.ts` |
| `apply/src/restore.ts` | altered file is left | `safe-apply-cli.test.ts` |
| `apply/src/restore.ts` | found as consented | `m16/executor.test.ts` |
| `apply/src/restore.ts` | half written only while unfinished | `restore.test.ts` |
| `apply/src/restore.ts` | a half written restoration is kept | `restore.test.ts` |
| `apply/src/restore.ts` | writes over what was judged | `restore.test.ts` |
| `apply/src/restore.ts` | half written from the right bytes | `restore.test.ts` |
| `apply/src/restore.ts` | restoration as consented | `restore.test.ts` |
| `apply-cli/src/index.ts` | no writing in CI | `safe-apply-cli.test.ts` |
| `apply-cli/src/index.ts` | a person applies | `safe-apply-cli.test.ts` |
| `apply-cli/src/index.ts` | exact answer | `safe-apply-cli.test.ts` |
| `apply-cli/src/index.ts` | a person restores | `safe-apply-cli.test.ts` |
| `apply-cli/src/index.ts` | terminal control characters | `safe-apply-cli.test.ts` |
| `infrastructure/src/journal.ts` | record is private | `consent-journal.test.ts` |

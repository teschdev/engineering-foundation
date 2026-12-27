<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Safe apply (M12, part 2: consent and record)

Nothing here writes to a project. There is no executor and no command yet. See the
[qualification](APPLY-QUALIFICATION.md) for what a later writer can and cannot guarantee.

## The plan is derived again

A plan presented for application is only a claim. EFT reads the project again and uses the plan
it derives itself. An edited or outdated plan, or one whose content differs from this project's, is refused, and so is any change that the
assessment can see, related to the selected operations or not.

## Consent

A consent names one plan content and a selection of its operations, with their prerequisites. It exists
in memory only, in the session that granted it, and is spent by its first use, successful or not.
There is no approval of everything and no unattended mode. Who is asked, and how, belongs to the
command line (M15).

## Record

Before a change, an attempt is written to a directory outside the project that only the current
user can read: the original bytes, then the intent with the names to be used beside each target,
then one new file per state change. Nothing is rewritten. An attempt with an unsettled operation,
or one that cannot be read, is reported as unresolved for a person to look at.

## Limits

- The record holds original file contents. It is not encrypted or removed automatically.
- Choosing another record directory hides earlier attempts. The lock beside the target, part of
  the executor, is what stops a second attempt.
- Containment is checked by path and by the mount list, again before each write. A process that
  moves directories between the check and the write is outside what this guards against.
- An attempt is matched to a project by its directory and by paths that contain one another. A
  project that was both copied and removed, or reached only through a mount, is not matched.
- A process that dies while writing the record leaves a folder reported as unreadable to every
  project that shares the journal, until someone removes it.
- Case-insensitive filesystems are not covered.
- A digest detects damage, not deliberate tampering by someone with access to the record.
- Durability is requested with `fsync`; power loss was not exercised.

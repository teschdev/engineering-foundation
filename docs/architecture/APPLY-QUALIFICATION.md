<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Safe apply qualification (M12, part 1)

What Node 24 alone guarantees on Linux x86_64, without native code or subprocesses.
Temporary directories only. No product code writes to a project.

Evidence: **test** is in `tests/apply-qualification.test.ts`; **manual** was observed once
during this qualification; **docs** follows from the Node interface and was not exercised.

| Need | Finding | Verdict | Evidence |
|---|---|---|---|
| Create a file without overwriting | Staging, then `link`, fails if anything is at the destination | Met | test |
| Replace only if unchanged | No conditional replace was found. A plain `rename` loses an edit made after the check | Not met directly | test, docs |
| Replace without overwriting an edit | Set the original aside, verify it, publish with `link`, keep the aside copy | Met for cooperating writers, with costs | test |
| Stay inside the project | Directories opened one component at a time with `O_NOFOLLOW`, then used through `/proc/self/fd` | Partly met | test |
| Refuse mount points | A bind mount on the same filesystem keeps the device number and appears in `/proc/self/mountinfo` | Mount list must be read | manual |
| Keep permissions | Mode bits are copied to the staged file. With an ACL these bits are its mask | Met only without an ACL | test, docs |
| Keep ownership | A file of another user or group is refused before anything moves | Planned refusal | docs |
| Keep extended attributes and ACLs | Node has no interface to read or copy them | Not met | docs |
| Flush to disk | `fsync` works on files and directories | Available; power loss not testable | test |
| Know the filesystem | `statfs` returns a type number | Allow list still to be built | test |

## Replacement by setting aside

1. Take an exclusive lock file for the target. 2. Refuse anything but a plain, single-name file
of the current user and group, and compare its bytes. 3. Stage all the new bytes in a new file, copy the mode,
flush. 4. Rename the target to a unique aside name. 5. Compare the aside bytes. 6. Link the staged
file (or, on a difference, the original) to the target; if something is there, keep it and stop,
leaving the lock. 7. Flush the directory, compare the aside bytes again and keep that file.

## What it does not guarantee

- Between steps 4 and 6 the file does not exist. A watching tool can see it missing, and a crash
  there leaves it missing, with the original under the aside name and the lock in place. The
  journal has to record both names before step 4.
- A program that already holds the old file open can write to it at any later moment. Those bytes
  are in the aside copy only, so discarding that copy can lose them.
- The lock and the unique names protect against other EFT attempts and ordinary editors, not
  against a hostile process. The stable tree assumption of the security model stays.
- A directory moved out of the project takes its handle with it.
- Extended attributes and ACLs are lost on a replaced file and cannot be detected. On a file
  with an ACL this can **widen access**: the copied group bits held the mask, and without the ACL
  they apply to the owning group.
- A real process death also leaves the staged file behind. The test stands in for it with an
  exception, which still runs the cleanup. A full disk was not exercised.
- Only the filesystem of the test machine and CI has been exercised.

## Recommendation

Proceed with both operations on Linux, on an allow list that starts with ext4: creation by `link`,
replacement by setting aside. Before consent, state the momentary absence, the lost extended
attributes and that the aside copy must be kept. Do not add native code.

## Superseded in M16

The executor no longer sets the original aside. It writes into the file, so the file is never absent and keeps
its attributes, at the price of an edit saved into it during the write. The owner chose this after seeing both
costs. The findings above remain true of Node; see [safe apply](SAFE-APPLY.md) for what happens now.

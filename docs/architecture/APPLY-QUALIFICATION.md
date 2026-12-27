<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Safe apply qualification (M12, part 1)

What Node 24 alone guarantees on Linux x86_64, without native code or subprocesses.
`tests/apply-qualification.test.ts` demonstrates each row on temporary directories.
No product code writes to a project.

| Need | Finding | Verdict |
|---|---|---|
| Create a file without overwriting | Staging, then `link`, fails if anything is at the destination | Met |
| Replace only if unchanged | No conditional replace. A plain `rename` loses an edit made after the check | Not met directly |
| Replace without losing bytes | Set the original aside, verify it, publish with `link`, keep the aside copy | Met, with a cost |
| Stay inside the project | `O_NOFOLLOW` directory handles through `/proc/self/fd` survive a swapped path | Partly met |
| Refuse mount points | A bind mount keeps the same device number; only `/proc/self/mountinfo` shows it | Met by reading the mount list |
| Keep permissions | Mode bits can be copied. A file owned by another user must be refused | Met for mode |
| Keep extended attributes and ACLs | Node has no interface to read or copy them | Not met |
| Flush to disk | `fsync` works on files and directories | Available; power loss not testable |

## Replacement by setting aside

1. Stage the new bytes. 2. Rename the target aside. 3. Compare the aside bytes; on a difference,
link them back and stop. 4. Link the staged file to the target; if something is already there, keep
it and stop. 5. Compare the aside bytes again and keep that file until the person discards it.

No edit is overwritten. The cost: between steps 2 and 4 the file does not exist, so a watching tool
can see it missing, and a crash there leaves it missing until restored from the aside copy. The
journal has to record the aside path before step 2.

## What remains open

- A directory moved out of the project by another process takes its handle with it. The stable
  tree assumption stays.
- Extended attributes and ACLs are lost on a replaced file and cannot be detected.
- Mount detection by dev number is insufficient; the executor must read the mount list.
- Which filesystems to allow. Only the one in this run (ext4) has been exercised.
- Power loss behaviour is not demonstrated.

## Recommendation

Proceed with both operations on Linux ext4, using creation by `link` and replacement by setting
aside. State the two limits (momentary absence, lost extended attributes) before consent. Do not
add native code.

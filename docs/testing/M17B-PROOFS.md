# M17B proofs

## Installing bubblewrap

`setup check` offers to install bubblewrap. The `install` job of CI does it for real, with the built
package, on a runner from which the package was removed first: the answer `no` installs nothing, and
`install` runs `sudo apt-get install bubblewrap`, after which the build runs inside it. The build is a
stand-in that prints one line, not an Angular build. The command is started without the CI variables,
since it refuses to build in CI.

On the `ubuntu-26.04` runner image, bubblewrap 0.11.1 was installed and the stand-in build ran.

Not tried: `dnf`, `zypper` and `pacman`, a `sudo` that asks for a password, and a package manager that
stops to ask before installing.

## Other Ubuntu releases and arm64

The `systems` job of CI runs on GitHub runners.

| Runner | Kernel | bubblewrap | Result |
|---|---|---|---|
| `ubuntu-26.04`, x86-64 (`verify`) | not printed | 0.11.1 | Works |
| `ubuntu-26.04-arm` | 7.0 | 0.11.1 | Works |
| `ubuntu-24.04`, x86-64 and arm64 | 7.0 | 0.9.0 | Refused: AppArmor restricts user namespaces. Works with `bwrap-userns-restrict` |
| `ubuntu-22.04`, x86-64 and arm64 | 6.8 | 0.6.1 | Refused: bubblewrap too old |

Not tried: other kernels than those of the runners, such as the 6.8 that Ubuntu 24.04 first shipped, and
32-bit systems, where nothing is built.

## Other distributions

The `distributions` job runs the sandbox and `check` tests as a user without privileges inside containers
started with `--privileged`, on an `ubuntu-latest` runner with its AppArmor restriction turned off. That
turns off Docker's own confinement, so running `check` inside an ordinary container was not tried.

| Container | bubblewrap | Result |
|---|---|---|
| Fedora 45 (`fedora:latest`) | 0.13.1 | Tests pass |
| Debian 13 and Debian 12 | 0.12.0 | Tests pass |
| AlmaLinux 10.3 | 0.10.0 | Tests pass |
| AlmaLinux 9.9 | 0.6.3 | Refused: bubblewrap too old |

A container uses the kernel of the machine that runs it. So the table above shows that the programs and the
bubblewrap of these distributions work, and says nothing of their kernels, of **SELinux** as Fedora and
RHEL enforce it, or of their defaults for user namespaces. A container has no systemd user session, so the
limit on memory and processes was not tried there. RHEL itself was not run: AlmaLinux is rebuilt from its
sources. openSUSE, Arch and others were not tried.

### Virtual machines with SELinux

The `machines` job starts the official cloud image of each system, with its own kernel and SELinux enforcing,
and runs the same tests in it over SSH, the limit on memory and processes included.

| System | Kernel | bubblewrap | Result |
|---|---|---|---|
| Fedora 45 Cloud | 7.2.11 | 0.13.1 | Tests pass |
| AlmaLinux 10.3 | 6.12.0 | 0.10.0 | Tests pass |

The tests build with stand-ins, so **no real Angular build ran under SELinux**. The files were in a folder of
the home directory, on an ext4 disk added for the test: these images use other file systems, on which
`setup apply` does not write. Other SELinux modes or policies, and users confined by it, were not tried.

## Power loss

`scripts/power-loss.mts`, the `power` job of CI, starts a virtual machine with an ext4 disk, runs
`setup apply` or `setup restore` through the same code the command uses, and kills the emulator at a chosen
moment. It then starts the machine again, looks at the file and the record, removes the lock as a person
would, and restores.

| Cut | The file holds | Record | Restoring gives back the original |
|---|---|---|---|
| `apply`, before the first byte | The original | One unfinished attempt | Yes |
| `apply`, half written | The original, or half written | One unfinished attempt | Yes |
| `apply`, half written and already on disk | Half written | One unfinished attempt | Yes |
| `apply`, written and flushed | The new content | One unfinished attempt | Yes |
| `apply`, finished | The new content | Closed | Yes |
| `restore`, before the first byte | The changed content | Unfinished | Yes |
| `restore`, half written and already on disk | Half written | Unfinished | Yes |
| `restore`, written and flushed | The original | Unfinished | Already there |
| `restore`, finished | The original | Closed | Already there |

Tried by hand on 2026-12-30, each of these removals makes the job fail: the `fsync` of the written file
(the new content is gone after the cut), the `fsync` of the record files (the record cannot be read) and the
`fsync` of the record folders (a step is lost, and restoring says it left the file as it is). Other removals
were not tried.

The cut stops the machine: what its system had not sent to the virtual disk is lost. Everything the disk had
received is kept, whether or not the system asked it to be made permanent. So the job shows that the data
left the system's memory, **not that a drive with a cache of its own keeps it**: it would not notice a
missing order to empty that cache. A real computer was not tried. Also not tried: cuts between these
moments, restoring a file that had been deleted, `setup clean`, `setup check`, a file system mounted with
other options than the defaults, and whether the lock file survives (a person removes it either way).

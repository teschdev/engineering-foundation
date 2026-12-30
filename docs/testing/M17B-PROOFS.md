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

Not tried: other distributions, other kernels than those of the runners, such as the 6.8 that Ubuntu 24.04
first shipped, and 32-bit systems, where nothing is built.

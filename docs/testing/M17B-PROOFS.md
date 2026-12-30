# M17B proofs

## Installing bubblewrap

`setup check` offers to install bubblewrap. The `install` job of CI does it for real, with the built
package, on a runner from which the package was removed first: the answer `no` installs nothing, and
`install` runs `sudo apt-get install bubblewrap`, after which the build runs inside it.

First run, on the `ubuntu-26.04` runner image: bubblewrap 0.11.1 was installed and the build ran.

Not tried: `dnf`, `zypper` and `pacman`, a `sudo` that asks for a password, and a package manager that
stops to ask before installing.

#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# Runs the sandbox and `setup check` tests in another distribution, inside a container that is thrown
# away, as a user without privileges. `$1`, when given, is the reason the check has to give there.
set -eu
if [ -e /usr/bin/dnf ]; then
  dnf install -y -q bubblewrap keyutils util-linux findutils procps-ng python3
else
  apt-get update -qq
  apt-get install -y -qq bubblewrap keyutils util-linux procps python3 >/dev/null
fi
. /etc/os-release
echo "$PRETTY_NAME: $(bwrap --version)"
cp -a /repo /tmp/work
chown -R 1000:1000 /tmp/work
tests='tests/sandbox.test.ts tests/setup-check.test.ts tests/setup-check-proofs.test.ts'
run() {
  cd /tmp/work
  setpriv --reuid=1000 --regid=1000 --clear-groups env HOME=/tmp PATH=/node/bin:/usr/bin:/bin "$@"
}
if [ -n "${1:-}" ]; then
  run EFT_EXPECT_REASON="$1" node node_modules/vitest/vitest.mjs run tests/sandbox.test.ts \
    -t 'says why it cannot run' | tee /tmp/out.log
  grep -q '1 passed' /tmp/out.log
else
  run EFT_REQUIRE_SANDBOX=1 node node_modules/vitest/vitest.mjs run $tests
fi

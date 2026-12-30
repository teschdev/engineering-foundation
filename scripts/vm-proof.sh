#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
# Runs the sandbox and `setup check` tests in a virtual machine of another distribution, with its own
# kernel and its SELinux enforcing. `$1` is `fedora` or `almalinux`. The image is the official cloud image,
# checked against the SHA-256 published beside it. Needs qemu, genisoimage and /dev/kvm; `$NODE_HOME` is
# the Node to run there.
set -eu
case "$1" in
  fedora)
    base=https://dl.fedoraproject.org/pub/fedora/linux/releases/45/Cloud/x86_64/images
    sums=$(curl -fsSL "$base/" | grep -oE 'Fedora-Cloud-45-[0-9.]+-x86_64-CHECKSUM' | head -n 1)
    pattern='Fedora-Cloud-Base-Generic-45-[0-9.]+\.x86_64\.qcow2'
    ;;
  almalinux)
    base=https://repo.almalinux.org/almalinux/10/cloud/x86_64/images
    sums=CHECKSUM
    pattern='AlmaLinux-10-GenericCloud-latest\.x86_64\.qcow2'
    ;;
  *) echo "unknown system: $1" >&2 && exit 2 ;;
esac

repository=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'test ! -f "$work/pid" || kill "$(cat "$work/pid")" 2>/dev/null || true; rm -rf "$work"' EXIT
cd "$work"

curl -fsSL "$base/$sums" -o sums
image=$(grep -oE "$pattern" sums | head -n 1)
curl -fsSL "$base/$image" -o "$image"
# Fedora writes `SHA256 (name) = sum`, AlmaLinux `sum  name`.
expected=$(awk -v name="$image" '$2 == "(" name ")" { print $4 } $2 == name { print $1 }' sums | head -n 1)
test -n "$expected"
echo "$expected  $image" | sha256sum -c -

ssh-keygen -q -t ed25519 -N '' -f key
cat > user-data <<END
#cloud-config
users:
  - name: eft
    sudo: 'ALL=(ALL) NOPASSWD:ALL'
    shell: /bin/bash
    ssh_authorized_keys: ['$(cat key.pub)']
END
echo 'instance-id: eft' > meta-data
genisoimage -quiet -output seed.iso -volid cidata -joliet -rock user-data meta-data
qemu-img create -q -f qcow2 -b "$image" -F qcow2 system.qcow2 20G
# `setup apply`, which some tests need, writes only on ext4, and these images use other file systems.
qemu-img create -q -f raw work.img 4G

qemu-system-x86_64 -accel kvm -cpu host -smp 2 -m 4096 -display none -daemonize -pidfile pid \
  -serial file:console.log \
  -drive file=system.qcow2,if=virtio -drive file=work.img,if=virtio,format=raw \
  -drive file=seed.iso,if=virtio,format=raw,readonly=on \
  -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:2222-:22

guest() {
  ssh -q -i key -p 2222 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    -o ConnectTimeout=5 eft@127.0.0.1 "$@"
}
tries=0
until guest true 2>/dev/null; do
  tries=$((tries + 1))
  test "$tries" -lt 60 || { tail -n 60 console.log >&2; exit 1; }
  sleep 5
done

guest 'set -eu
  sudo cloud-init status --wait >/dev/null || true
  sudo dnf install -y -q bubblewrap keyutils util-linux findutils procps-ng python3 tar e2fsprogs
  sudo mkfs.ext4 -q /dev/vdb
  mkdir work && sudo mount /dev/vdb work && sudo chown eft:eft work && sudo restorecon -R work
  mkdir work/repo work/node work/tmp
  sudo loginctl enable-linger eft'
tar -C "$repository" -cf - . | guest 'tar -C work/repo -xf -'
tar -C "$NODE_HOME" -cf - . | guest 'tar -C work/node -xf -'

# A new connection, so that the user session of systemd is there for the limit on the build.
guest 'set -eu
  . /etc/os-release
  echo "$PRETTY_NAME, kernel $(uname -r), $(bwrap --version), SELinux $(getenforce)"
  test "$(getenforce)" = Enforcing
  cd work/repo
  status=0
  env TMPDIR="$HOME/work/tmp" PATH="$HOME/work/node/bin:$PATH" EFT_REQUIRE_SANDBOX=1 EFT_REQUIRE_LIMITS=1 \
    node node_modules/vitest/vitest.mjs run \
    tests/sandbox.test.ts tests/setup-check.test.ts tests/setup-check-proofs.test.ts || status=$?
  echo "SELinux denials:"
  sudo ausearch -m avc -ts boot 2>/dev/null | tail -n 20 || true
  exit $status'

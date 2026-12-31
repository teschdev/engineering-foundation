<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Try safe apply in five minutes

This is experimental and writes only inside a Git repository. You need a checkout, the
toolchain from the [README](../README.md), and Linux with an ext4 disk.

The [example project](../examples/safe-apply) uses TypeScript 5 without `strict`.

Run the commands from the root of the checkout, after installing its dependencies once:

```sh
corepack pnpm install --frozen-lockfile
```

## 1. Make a copy

```sh
rm -rf /tmp/eft-demo /tmp/eft-record
cp -r examples/safe-apply /tmp/eft-demo
```

If `/tmp` is not ext4 on your machine, use a directory in your home instead.

## 2. See what would change

```sh
corepack pnpm safe-apply plan /tmp/eft-demo
```

It names `tsconfig.json`, the line it would add, `"strict": true,`, and the risk. Nothing is
written.

## 3. Apply it

```sh
git -C /tmp/eft-demo init -q && git -C /tmp/eft-demo add -A
corepack pnpm safe-apply apply /tmp/eft-demo --record /tmp/eft-record
```

Read the two costs and type exactly what it asks. The original is kept in the record folder.
It ends with what was verified: the file holds the change, and the policy is met.

## 4. Check it again

```sh
corepack pnpm safe-apply verify /tmp/eft-demo --record /tmp/eft-record
```

It reads the copy again and writes nothing. Add `"strictNullChecks": false` to `tsconfig.json`
and run it once more: the file no longer holds the change, and the policy is not met. Remove that
line again before the next step, or `restore` leaves the file as it is.

## 5. Put it back

```sh
corepack pnpm safe-apply restore /tmp/eft-demo --record /tmp/eft-record
```

Pick the change from the list. `tsconfig.json` returns byte for byte. Edit the file before this
step and see that `restore` leaves your edit alone.

The record keeps your original files until you delete it:

```sh
corepack pnpm safe-apply clean --record /tmp/eft-record
```

It asks first. What it deletes can no longer be restored.

## Next

See it catch a template error in an [Angular project](SAFE-APPLY-ANGULAR.md).

## What it does not do yet

Only `strict` (TypeScript 5 and 6) and `strictTemplates` (Angular 17 to 22) are applied. From TypeScript 6
and Angular 22 both are on by default, so only a written `false` is changed. Other findings
are listed for you. See [safe apply](architecture/SAFE-APPLY.md) for the limits, and
[contributing](../CONTRIBUTING.md) to add a framework.

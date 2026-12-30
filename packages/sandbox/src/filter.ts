// SPDX-License-Identifier: MPL-2.0
/**
 * A seccomp program that refuses the kernel keyring, which no namespace separates. A call made
 * through another call interface, such as the 32-bit one, ends the process.
 */
const interfaces = {
  // AUDIT_ARCH and the numbers of add_key, request_key and keyctl.
  x64: { audit: 0xc000003e, keyring: [248, 249, 250] },
  arm64: { audit: 0xc00000b7, keyring: [217, 218, 219] }
} as const

const load = 0x20
const jumpIfEqual = 0x15
const jumpIfAtLeast = 0x35
const give = 0x06
const allow = 0x7fff0000
const kill = 0x80000000
/** SECCOMP_RET_ERRNO with EPERM. */
const refuse = 0x00050001

export const hasFilter = (arch: string): arch is keyof typeof interfaces => Object.hasOwn(interfaces, arch)

export function keyringFilter(arch: keyof typeof interfaces): Uint8Array {
  const { audit, keyring } = interfaces[arch]
  const program: [code: number, ifTrue: number, ifFalse: number, value: number][] = [
    [load, 0, 0, 4],
    [jumpIfEqual, 1, 0, audit],
    [give, 0, 0, kill],
    [load, 0, 0, 0],
    // x32 shares the identifier of x86-64 and sets this bit in the number.
    [jumpIfAtLeast, 0, 1, 0x40000000],
    [give, 0, 0, kill],
    ...keyring.map((call, at): [number, number, number, number] => [
      jumpIfEqual,
      keyring.length - at,
      0,
      call
    ]),
    [give, 0, 0, allow],
    [give, 0, 0, refuse]
  ]
  const bytes = Buffer.alloc(program.length * 8)
  program.forEach(([code, ifTrue, ifFalse, value], at) => {
    bytes.writeUInt16LE(code, at * 8)
    bytes.writeUInt8(ifTrue, at * 8 + 2)
    bytes.writeUInt8(ifFalse, at * 8 + 3)
    bytes.writeUInt32LE(value, at * 8 + 4)
  })
  return bytes
}

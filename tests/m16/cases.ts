// SPDX-License-Identifier: MPL-2.0
/** A seeded sequence, so that a failure names the case that produced it. */
export async function cases(
  seed: number,
  count: number,
  check: (pick: (size: number) => number) => void | Promise<void>
): Promise<void> {
  let state = seed
  const pick = (size: number): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    // The low bits of this generator repeat quickly.
    return (state >>> 16) % size
  }
  for (let i = 0; i < count; i++) {
    const start = state
    try {
      await check(pick)
    } catch (cause) {
      throw Error('seed=' + seed + ' case=' + i + ' state=' + start, { cause })
    }
  }
}

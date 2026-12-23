// SPDX-License-Identifier: MPL-2.0
export function canonical(input: unknown): string {
  return JSON.stringify(input, (_key: string, v: unknown): unknown => {
    if (!v || Array.isArray(v) || typeof v !== 'object') return v
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  })
}

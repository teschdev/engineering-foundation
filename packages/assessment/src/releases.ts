// SPDX-License-Identifier: MPL-2.0
// Imports nothing: scripts/releases.mts reads it straight from source.
// Where an absent setting still means off, and where it means on.
export const releases = {
  typescript: { off: /^5\./u, on: /^6\.0\.\d+$/u },
  angular: { off: /^(?:17|18|19|20|21)\./u, on: /^22\.\d+\.\d+$/u }
} as const

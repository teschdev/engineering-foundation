// SPDX-License-Identifier: MPL-2.0
import { removeStore } from '@eft/infrastructure/install'
import { keptInstallations, removeAttempts as remove } from '@eft/infrastructure/journal'

export { surveyRecord, type Survey } from '@eft/infrastructure/journal'

/**
 * The packages kept for an installation go with its record. Only those of a record removed here:
 * another run may be waiting for an answer about packages that no record names yet.
 */
export function removeAttempts(directory: string, ids: readonly string[]): { removed: number; left: number } {
  const before = keptInstallations(directory)
  const answer = remove(directory, ids)
  const after = keptInstallations(directory)
  if (before && after) for (const id of before) if (!after.has(id)) removeStore(directory, id)
  return answer
}

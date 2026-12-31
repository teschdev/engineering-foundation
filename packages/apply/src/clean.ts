// SPDX-License-Identifier: MPL-2.0
import { sweepStores } from '@eft/infrastructure/install'
import { keptInstallations, removeAttempts as remove } from '@eft/infrastructure/journal'

export { surveyRecord, type Survey } from '@eft/infrastructure/journal'

/** The packages kept for an installation go with its record. */
export function removeAttempts(directory: string, ids: readonly string[]): { removed: number; left: number } {
  const answer = remove(directory, ids)
  const kept = keptInstallations(directory)
  if (kept) sweepStores(directory, kept)
  return answer
}

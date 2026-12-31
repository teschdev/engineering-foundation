// SPDX-License-Identifier: MPL-2.0
import { checkRecordOutside } from '@eft/infrastructure/journal'
import { repositoryOf } from '@eft/infrastructure/writer'

export { repositoryOf }

/**
 * EFT writes only inside a Git repository, so that a person can always review what it did. It
 * works with uncommitted changes, and keeps its record outside the repository.
 */
export function requireRepository(root: string, record?: string): string {
  const repository = repositoryOf(root)
  if (!repository) throw Error('not-a-git-repository')
  if (record !== undefined) checkRecordOutside(record, repository)
  return repository
}

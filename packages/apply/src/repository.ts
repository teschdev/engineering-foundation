// SPDX-License-Identifier: MPL-2.0
import { dirname } from 'node:path'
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
  if (record !== undefined) {
    checkRecordOutside(record, repository)
    // Nor in any other one: a worktree's main checkout, a superproject, an unrelated repository.
    if (repositoryOf(dirname(record))) throw Error('journal-inside-repository')
  }
  return repository
}

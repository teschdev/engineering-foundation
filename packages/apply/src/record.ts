// SPDX-License-Identifier: MPL-2.0
import { dirname } from 'node:path'
import { checkRecordOutside } from '@eft/infrastructure/journal'
import { repositoryOf } from '@eft/infrastructure/writer'

export { repositoryOf }

/**
 * The record holds original files, so it is kept out of the project and, where there is one, out
 * of any repository it could be committed to. The project itself needs none: Git has no part in
 * what is written.
 */
export function checkRecord(root: string, record: string): void {
  checkRecordOutside(record, root)
  if (repositoryOf(dirname(record))) throw Error('journal-inside-repository')
}

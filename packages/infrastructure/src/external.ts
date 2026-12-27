// SPDX-License-Identifier: MPL-2.0
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { declarative, type Document } from './formats.js'

/** Reads an operator-selected JSON artifact: regular file, bounded, strict, no duplicate keys. */
export function readArtifact(path: string, maxBytes: number): Document {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile()) throw Error('not-a-file')
    if (info.size > maxBytes) throw Error('artifact-too-large')
    const bytes = readFileSync(fd)
    if (bytes.length > maxBytes) throw Error('artifact-too-large')
    return parseArtifact(decode(bytes))
  } finally {
    closeSync(fd)
  }
}
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('invalid-artifact')
  }
}
export function parseArtifact(text: string): Document {
  try {
    return declarative(text, 'artifact.json', new Set())
  } catch {
    throw Error('invalid-artifact')
  }
}
/** Creates a new owner-only file outside the inspected target. Never overwrites. */
export function writeOutside(root: string, destination: string, text: string): void {
  // The native call follows links before applying "..", as the operating system does.
  const parent = realpathSync.native(dirname(destination))
  const inspected = statSync(realpathSync.native(root))
  for (let current = parent; ; current = dirname(current)) {
    const info = statSync(current)
    if (info.dev === inspected.dev && info.ino === inspected.ino) throw Error('destination-inside-target')
    if (current === dirname(current)) break
  }
  const file = join(parent, basename(destination))
  const fd = openSync(file, 'wx', 0o600)
  try {
    writeFileSync(fd, text)
  } catch (error) {
    unlinkSync(file)
    throw error
  } finally {
    closeSync(fd)
  }
}

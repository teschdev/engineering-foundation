// SPDX-License-Identifier: MPL-2.0
import { moduleStyles, operationId, type Effect, type ModuleStyle, type Observed } from './change.js'

/**
 * Makes a flat ESLint configuration load the rules EFT keeps in their own file: one import and one
 * spread, both fixed text. Where they go is found by reading the file, never by running it.
 */
/** The file of rules for each style, beside the configuration, and the line that loads it. */
export const loadedModules = {
  esm: { file: 'eslint.eft.mjs', line: "import eft from './eslint.eft.mjs'" },
  commonjs: { file: 'eslint.eft.cjs', line: "const eft = require('./eslint.eft.cjs')" }
} as const
export const spreadEntry = '...eft,'

export type LoadEffect = Extract<Effect, { kind: 'load-config' }>
/** Positions in the decoded text: before the first statement, and just inside the list of configurations. */
export interface LoadPoints {
  readonly style: ModuleStyle
  readonly importAt: number
  readonly spreadAt: number
}
export interface LoadPreview {
  readonly path: string
  readonly line: number
  readonly addedLines: readonly string[]
  readonly risk: string
}
export interface LoadProposal {
  readonly state: Observed['state']
  readonly editable: boolean
  readonly effect: LoadEffect | null
  readonly preview: LoadPreview | null
}
export const loadRisk = 'May report lint errors that were not reported before.'
const maxBytes = 262144

/** Null for bytes that are not plain UTF-8 text without a byte order mark. */
function decode(bytes: Uint8Array): string | null {
  if (bytes.length > maxBytes || (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function loaded(text: string, { style, importAt, spreadAt }: LoadPoints): string {
  if (
    !moduleStyles.includes(style) ||
    !Number.isSafeInteger(importAt) ||
    !Number.isSafeInteger(spreadAt) ||
    importAt < 0 ||
    spreadAt <= importAt ||
    spreadAt > text.length
  )
    throw Error('invalid-effect')
  const newline = text.includes('\r\n') ? '\r\n' : '\n'
  const after = text.slice(spreadAt)
  // On its own line when the list is written over several, beside the bracket when it is not.
  const spread = /^\r?\n/u.test(after) ? newline + '  ' + spreadEntry : spreadEntry + ' '
  return text.slice(0, importAt) + loadedModules[style].line + newline + text.slice(importAt, spreadAt) + spread + after
}

async function digest(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return 'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Proposes the two lines, or leaves the file to a person. It reads and writes nothing. */
export async function proposeConfigLoad(input: {
  readonly path: string
  readonly bytes: Uint8Array
  /** Null when the layout is not one that is recognized. */
  readonly points: LoadPoints | null
}): Promise<LoadProposal> {
  const { path, bytes, points } = input
  const text = decode(bytes)
  const none = { state: 'absent', editable: false, effect: null, preview: null } as const
  if (text === null || !points) return none
  const next = new TextEncoder().encode(loaded(text, points))
  const effect: LoadEffect = {
    kind: 'load-config',
    path,
    style: points.style,
    importAt: points.importAt,
    spreadAt: points.spreadAt,
    beforeDigest: await digest(bytes),
    afterDigest: await digest(next)
  }
  await operationId(effect) // rejects an unsafe path
  const line = text.slice(0, points.spreadAt).split('\n').length
  return {
    state: 'absent',
    editable: true,
    effect,
    preview: { path, line, addedLines: [loadedModules[points.style].line, spreadEntry], risk: loadRisk }
  }
}

/** The bytes of the file with the two lines, refused unless they are the ones the plan said. */
export async function loadedBytes(effect: LoadEffect, bytes: Uint8Array): Promise<Uint8Array> {
  const text = decode(bytes)
  if (text === null || (await digest(bytes)) !== effect.beforeDigest) throw Error('stale-or-altered-plan')
  const next = new TextEncoder().encode(loaded(text, effect))
  if ((await digest(next)) !== effect.afterDigest) throw Error('stale-or-altered-plan')
  return next
}

// SPDX-License-Identifier: MPL-2.0
import { operationId, type Effect, type Observed } from './change.js'

/** The closed catalog. Content is fixed, factual and holds nothing a tool would execute. */
export const documentTemplates = {
  'architecture-overview': [
    '# Architecture overview',
    '',
    'This file was proposed empty on purpose. The team completes and reviews it.',
    '',
    '## Parts of the system',
    '',
    '## How the parts depend on each other',
    '',
    '## Decisions and their reasons',
    ''
  ].join('\n'),
  /** Loaded by the line EFT adds to the ESLint configuration. */
  'eslint-disable-reason': [
    '// Added by Engineering Foundation. Every eslint-disable comment has to say why.',
    '// A reviewer decides whether the reason is good enough.',
    "import comments from '@eslint-community/eslint-plugin-eslint-comments'",
    '',
    'export default [',
    '  {',
    "    plugins: { '@eslint-community/eslint-comments': comments },",
    "    rules: { '@eslint-community/eslint-comments/require-description': 'error' }",
    '  }',
    ']',
    ''
  ].join('\n'),
  /** The same rules for a configuration written as CommonJS. */
  'eslint-disable-reason-commonjs': [
    '// Added by Engineering Foundation. Every eslint-disable comment has to say why.',
    '// A reviewer decides whether the reason is good enough.',
    "const comments = require('@eslint-community/eslint-plugin-eslint-comments')",
    '',
    'module.exports = [',
    '  {',
    "    plugins: { '@eslint-community/eslint-comments': comments },",
    "    rules: { '@eslint-community/eslint-comments/require-description': 'error' }",
    '  }',
    ']',
    ''
  ].join('\n')
} as const
export type DocumentTemplate = keyof typeof documentTemplates

export type DocumentBlocker = 'destination-exists' | 'destination-unknown' | 'missing-directory'
export interface DocumentPreview {
  readonly path: string
  readonly template: DocumentTemplate
  readonly content: string
  readonly mode: '0644'
}
export interface DocumentProposal {
  readonly state: Observed['state']
  readonly editable: boolean
  readonly blocker: DocumentBlocker | null
  readonly effect: Extract<Effect, { kind: 'create-document' }> | null
  readonly preview: DocumentPreview | null
}
type Presence = 'present' | 'absent' | 'unknown'

/** Proposes creating one guidance file. The caller observes the disk; this reads and writes nothing. */
export async function proposeDocument(input: {
  readonly path: string
  readonly template: DocumentTemplate
  /** Whether anything, of any kind or letter case, is at the path. */
  readonly destination: Presence
  readonly directory: Presence
}): Promise<DocumentProposal> {
  const { path, template, destination, directory } = input
  if (!Object.hasOwn(documentTemplates, template)) throw Error('invalid-effect')
  const content = documentTemplates[template]
  const hash = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  const effect: DocumentProposal['effect'] = {
    kind: 'create-document',
    path,
    contentDigest:
      'sha256:' + Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  await operationId(effect) // rejects an unsafe path
  const stop = (state: Observed['state'], blocker: DocumentBlocker): DocumentProposal => ({
    state,
    editable: false,
    blocker,
    effect: null,
    preview: null
  })
  // What exists is preserved. Its adequacy is for a person to judge.
  if (destination === 'present') return stop('contrary', 'destination-exists')
  if (destination !== 'absent' || directory === 'unknown') return stop('unreadable', 'destination-unknown')
  if (directory !== 'present') return stop('absent', 'missing-directory')
  return {
    state: 'absent',
    editable: true,
    blocker: null,
    effect,
    preview: { path, template, content, mode: '0644' }
  }
}

// SPDX-License-Identifier: MPL-2.0
import { relative, type Observer, type View } from './view.js'

type Topic = 'architecture' | 'instructions' | 'guidelines'
const names: Record<Topic, RegExp> = {
  architecture: /(^|\/)(architecture|adr|decisions?)(\/|[-.])|\.(puml|mmd)$/i,
  instructions:
    /(^|\/)(AGENTS\.md|CLAUDE\.md|\.cursorrules|\.github\/(copilot-instructions\.md|instructions\/[^/]+\.instructions\.md)|\.cursor\/rules\/[^/]+\.mdc)$/,
  guidelines: /(^|\/)(CONTRIBUTING|SECURITY|DEVELOPMENT|ENGINEERING|GUIDELINES|STYLEGUIDE|TESTING)([-.]|\/)/i
}
const headings: Record<Topic, RegExp> = {
  architecture: /^#{1,6}\s+(architecture|arquitetura|architectural decisions|components|componentes)\b/i,
  instructions: /^#{1,6}\s+(agent instructions|instruções para agentes)\b/i,
  guidelines:
    /^#{1,6}\s+(development|contributing|contribuição|testing|testes|code review|coding conventions|engineering guidelines)\b/i
}
export function documents(topic: Topic, view: View, out: Observer): void {
  let count = 0
  const recognized = new Set<string>()
  const files = [...view.texts].sort(([a], [b]) => a.split('/').length - b.split('/').length)
  for (const [file, text] of files) {
    if (!view.owns(file) || !/\.mdc?$|\.(mmd|puml)$|\.cursorrules$/i.test(file)) continue
    const lines = text.split('\n', 10001)
    if (lines.length > 10000) {
      out.limit('document-line-limit')
      continue
    }
    const sections = lines.filter((line) => headings[topic].test(line))
    if (!names[topic].test(file) && !sections.length) continue
    count++
    const nonempty = text.trim().length > 0
    const depth = file.split('/').length - 1
    const parts = file.split('/').slice(0, -1)
    const ancestor = parts.some((_, i) => recognized.has(parts.slice(0, i).join('/')))
    recognized.add(parts.join('/'))
    out.fact(file, 'document', { nonempty, depth, ancestor, sections: sections.length }, 'file')
    if (!nonempty) {
      out.finding('empty-document', 'risk')
      continue
    }
    out.control('present', 'configured')
    let links = 0
    for (const [index, line] of lines.entries()) {
      if (line.length > 2048) {
        out.limit('long-document-line')
        continue
      }
      for (const match of line.matchAll(/\]\(([^)\s]+)\)/g)) {
        const ref = match[1]?.split('#')[0]
        if (!ref || !ref.endsWith('.md') || ref.includes(':')) continue
        if (++links > 64) {
          out.limit('link-limit')
          break
        }
        const target = relative(file, ref)
        const available = target !== undefined && view.texts.has(target)
        out.fact(file, 'local-document-reference', { available }, 'static-analysis', 'line ' + (index + 1))
        if (!available) {
          out.limit('unresolved-document-reference')
          out.finding('unconfirmed-link', 'insufficient-evidence')
        }
      }
    }
  }
  if (!count) {
    out.fact(view.root, 'recognized-document-inventory', { matches: 0 }, 'static-analysis')
    out.limit('other-document-formats-unknown')
  }
}

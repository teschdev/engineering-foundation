// SPDX-License-Identifier: MPL-2.0
import { execFileSync } from 'node:child_process'
import { posix } from 'node:path'

export function reviewArea(path: string): string {
  if (/^(?:\.github\/|scripts\/|eslint\.config\.|tsconfig.*\.json$|\.node-version$|\.npmrc$|vitest\.config\.|AGENTS\.md$|GOVERNANCE\.md$|SECURITY\.md$|LICENSE$|README\.md$|.*(?:^|\/)package\.json$|pnpm-|packages\/infrastructure\/)/.test(path)) return 'security and governance'
  if (/^(?:schemas\/|packages\/(?:core|contracts|assessment)\/|docs\/(?:architecture|adr|product|roadmap|specifications)\/)/.test(path)) return 'architecture'
  if (/^(?:tests\/|packages\/)/.test(path)) return 'implementation and tests'
  return 'manual classification'
}

// A span closes only on a run of exactly the opening width. Index the last
// occurrence so unmatched runs never hide the rest of the paragraph.
function inlineProse(text: string): string {
  const runs = [...text.matchAll(/`+/g)]
  const last = new Map<number, number>()
  for (const run of runs) last.set(run[0].length, run.index)
  let start = 0
  let width = 0
  const prose: string[] = []
  for (const run of runs) {
    const size = run[0].length
    if (width) {
      if (size === width) {
        start = run.index + size
        width = 0
      }
      continue
    }
    let slash = run.index
    while (slash > 0 && text[slash - 1] === '\\') slash--
    const opening = size - ((run.index - slash) % 2)
    if (opening && (last.get(opening) ?? -1) > run.index) {
      prose.push(text.slice(start, run.index))
      width = opening
    }
  }
  return [...prose, text.slice(start)].join(' ')
}

function markdownProse(markdown: string): string {
  const blocks: string[] = []
  const paragraph: string[] = []
  const listIndents: number[] = []
  let fence = ''
  let fenceIndent = 0

  function flush(): void {
    if (paragraph.length) blocks.push(inlineProse(paragraph.join('\n')))
    paragraph.length = 0
  }

  for (const raw of markdown.split(/\r\n?|\n/)) {
    if (fence) {
      const line = raw.startsWith(' '.repeat(fenceIndent))
        ? raw.slice(fenceIndent)
        : raw
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (close?.[1]?.startsWith(fence)) fence = ''
      continue
    }

    if (!raw.trim()) {
      flush()
      continue
    }

    const leading = /^ */.exec(raw)?.[0].length ?? 0
    while (listIndents.length && leading < (listIndents.at(-1) ?? 0)) {
      listIndents.pop()
      flush()
    }

    let indent = listIndents.at(-1) ?? 0
    let line = raw.slice(indent)
    const item = /^ {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/.exec(line)
    if (item) {
      flush()
      indent += item[0].length
      listIndents.push(indent)
      line = raw.slice(indent)
    }

    if (paragraph.length === 0 && /^(?: {4}| {0,3}\t)/.test(line)) continue

    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    const run = open?.[1]
    if (run && !(run.startsWith('`') && (open?.[2] ?? '').includes('`'))) {
      flush()
      fence = run
      fenceIndent = indent
    } else if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line)) {
      flush()
      blocks.push(inlineProse(line))
    } else {
      paragraph.push(line)
    }
  }

  flush()
  return blocks.join('\n')
}

// Check simple inline local links against the index. Never open a linked path.
export function missingLinks(file: string, markdown: string, files: ReadonlySet<string>): string[] {
  const missing: string[] = []
  for (const match of markdownProse(markdown).matchAll(/\]\(([^\s)#?]+)(?:[#?][^)]*)?\)/g)) {
    const link = match[1]
    if (!link || /^(?:[a-z]+:|\/\/)/i.test(link)) continue
    const target = posix.join(posix.dirname(file), link)
    if (!files.has(target) && ![...files].some((path) => path.startsWith(target.replace(/\/$/, '') + '/'))) missing.push(link)
  }
  return missing
}

function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8' })
}

if (import.meta.main) {
  const files = new Set(git('ls-files', '-z').split('\0').filter(Boolean))
  for (const file of files) {
    if (!file.endsWith('.md')) continue
    for (const link of missingLinks(file, git('show', ':' + file), files)) {
      console.error('Missing local link', JSON.stringify({ file, link }))
      process.exitCode = 1
    }
  }
  const base = process.argv[2]
  if (base) {
    if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Expected full base SHA')
    for (const path of git('diff', '--no-renames', '--name-only', '-z', base, 'HEAD').split('\0')) {
      if (path) console.log('Review', reviewArea(path), JSON.stringify(path))
    }
  }
}

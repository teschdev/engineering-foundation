// SPDX-License-Identifier: MPL-2.0
import type { Workspace } from '@eft/contracts'
import type { Snapshot } from '@eft/infrastructure'

/**
 * What the one page report adds to the audit: a script that cannot work, and a step, a setting or a
 * document that was searched for and not found. In doubt nothing is noted. The audit does not carry these.
 */
export interface Note {
  readonly state: 'Broken' | 'Not found'
  /** Relative path of the project, or an empty string for the workspace. */
  readonly project: string
  readonly layer: 2 | 3 | 4
  readonly capability: string
  readonly text: string
  readonly files: readonly string[]
  /** What to do about it, for the next steps of the report. */
  readonly step: Step
}
export interface Step {
  /** Lower comes first: what cannot work, then what gates a change, then what measures it. */
  readonly rank: number
  readonly title: string
  readonly why: string
  readonly how: string
}

type Data = Record<string, unknown>
function data(value: unknown): Data {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Data) : {}
}
const within = (dir: string, name: string): string => (dir === '.' ? name : dir + '/' + name)
/** The directory itself and every one above it, nearest first. */
function upwards(dir: string): string[] {
  const parts = dir === '.' ? [] : dir.split('/')
  return parts.map((_, i) => parts.slice(0, parts.length - i).join('/')).concat('.')
}
const sections = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']

// A binary and the packages that can provide it.
const providers: Record<string, readonly string[]> = {
  eslint: ['eslint'],
  biome: ['@biomejs/biome'],
  prettier: ['prettier'],
  jest: ['jest', 'jest-cli'],
  vitest: ['vitest'],
  mocha: ['mocha'],
  karma: ['karma'],
  tsc: ['typescript'],
  ng: ['@angular/cli'],
  nest: ['@nestjs/cli']
}
const concerns: Record<string, { capability: string; layer: 2 | 3 }> = {
  lint: { capability: 'quality.lint', layer: 2 },
  test: { capability: 'quality.unit-tests', layer: 2 },
  build: { capability: 'verification.build', layer: 3 },
  typecheck: { capability: 'quality.type-safety', layer: 2 }
}
// A script with any of these decides at run time what it calls.
const conditional = /\|\||<<|\$\(|`|(^|[;&|\n(])[ \t\r]*(if|case|command|which|test|\[\[?)(\s|$)/u
// Words that stand before the command they run.
const prefixes =
  /^([A-Za-z_]\w*=.*|cross-env|env|sudo|corepack|time|then|do|else|if|elif|while|until|!|\{|\})$/u

/**
 * A line without its comments and with the separators inside quotes made inert, in one pass. Text in a
 * substitution is left as it is, because it does run.
 */
function inert(line: string): string {
  let out = ''
  const unclosed = new Set<string>()
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === '#' && (i === 0 || /\s/u.test(line[i - 1]!))) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++
    } else if (c === '\\') out += c + (line[++i] ?? '')
    else if ((c === '"' || c === "'") && !unclosed.has(c)) {
      let end = i + 1
      while (end < line.length && line[end] !== c) end += c === '"' && line[end] === '\\' ? 2 : 1
      if (end >= line.length) {
        unclosed.add(c)
        out += c
        continue
      }
      const quoted = line.slice(i, end + 1)
      out += quoted.includes('$(') ? quoted : quoted.replace(/[;|&\n()`]/gu, '_')
      i = end
    } else out += c
  }
  return out
}
/** The commands of a shell line, each as its words. */
function commands(line: string): string[][] {
  return inert(line.replace(/\\\r?\n/gu, ' '))
    .replace(/\$\(\([^()]*\)\)/gu, '0')
    .split(/&&|\|\||\$\(+|[;|&\n()`]/u)
    .map((part) => {
      const words = part.trim().split(/\s+/u)
      let skipped = 0
      while (skipped < words.length && prefixes.test(words[skipped]!)) skipped++
      return words.slice(skipped)
    })
    .filter((words) => words.length && words[0])
}

const locked = new WeakMap<object, Set<string> | undefined>()
/** The package names of a lock file, or nothing when its format is not one read here. */
function lockedNames(document: Data, npm: boolean): Set<string> | undefined {
  if (!locked.has(document)) {
    const version = String(document['lockfileVersion'])
    const known = npm ? /^[23]$/u : /^[69]\.0$/u
    const keys = Object.keys(data(document['packages']))
    const names = keys.map((key) =>
      npm
        ? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length)
        : key.slice(key.startsWith('/') ? 1 : 0, key.indexOf('@', 2))
    )
    locked.set(document, known.test(version) && keys.length ? new Set(names) : undefined)
  }
  return locked.get(document)
}
/** True only when a lock file was read and it names none of these packages. */
function absentFromLock(snapshot: Snapshot, dir: string, packages: readonly string[]): boolean {
  for (const at of upwards(dir)) {
    const npm = snapshot.files.get(within(at, 'package-lock.json'))
    const pnpm = snapshot.files.get(within(at, 'pnpm-lock.yaml'))
    if (!npm && !pnpm) continue
    const names = npm && pnpm ? undefined : lockedNames((npm ?? pnpm)!, !!npm)
    return names !== undefined && !packages.some((name) => names.has(name))
  }
  return false
}
/** Yarn and Bun lock files are not read, so an npm lock beside them proves nothing. */
function otherManager(snapshot: Snapshot): boolean {
  if ([...snapshot.markers].some((path) => /(^|\/)(yarn\.lock|bun\.lockb?)$/u.test(path))) return true
  for (const [path, document] of snapshot.files) {
    if (path.includes('node_modules/')) continue
    if (/(^|\/)package\.json$/u.test(path) && /^(yarn|bun)/u.test(String(document['packageManager'])))
      return true
    if (path.startsWith('.github/workflows/') && /\b(yarn|bun)\b/u.test(JSON.stringify(document))) return true
  }
  return false
}
function declared(snapshot: Snapshot, dir: string, packages: readonly string[]): boolean {
  return upwards(dir).some((at) => {
    const manifest = snapshot.files.get(within(at, 'package.json'))
    return (
      manifest !== undefined &&
      sections.some((section) => packages.some((name) => Object.hasOwn(data(manifest[section]), name)))
    )
  })
}

/** The declared manager, or the one whose lock file is nearest. A lock elsewhere says nothing here. */
function manager(snapshot: Snapshot, dir: string): 'npm' | 'pnpm' | 'yarn' | 'bun' {
  for (const at of upwards(dir)) {
    const declared = String(snapshot.files.get(within(at, 'package.json'))?.['packageManager'] ?? '')
    const named = /^(npm|pnpm|yarn|bun)@/u.exec(declared)?.[1]
    if (named) return named as 'npm' | 'pnpm' | 'yarn' | 'bun'
  }
  for (const at of upwards(dir)) {
    if (snapshot.files.has(within(at, 'package-lock.json'))) return 'npm'
    if (snapshot.files.has(within(at, 'pnpm-lock.yaml'))) return 'pnpm'
    if (snapshot.markers.has(within(at, 'yarn.lock'))) return 'yarn'
    if (snapshot.markers.has(within(at, 'bun.lock')) || snapshot.markers.has(within(at, 'bun.lockb')))
      return 'bun'
  }
  return 'npm'
}
function broken(snapshot: Snapshot, dir: string): Note[] {
  const file = within(dir, 'package.json')
  const scripts = data(snapshot.files.get(file)?.['scripts'])
  const notes: Note[] = []
  for (const name of Object.keys(scripts).sort()) {
    const kind = /^(lint|test|build|typecheck)(:[\w-]+)?$/u.exec(name)?.[1]
    const script = scripts[name]
    if (!kind || typeof script !== 'string' || conditional.test(script)) continue
    const binary = [...new Set(commands(script).map((words) => words[0]!))].find((word) => {
      const packages = Object.hasOwn(providers, word) ? providers[word]! : undefined
      return !!packages && !declared(snapshot, dir, packages) && absentFromLock(snapshot, dir, packages)
    })
    const install = binary && (manager(snapshot, dir) === 'pnpm' ? 'pnpm add -D' : 'npm install --save-dev')
    if (binary)
      notes.push({
        state: 'Broken',
        project: dir,
        ...concerns[kind]!,
        text: `"${name}" script calls ${binary}, which is not in package.json or the lock file`,
        files: [file],
        step: {
          rank: 0,
          title: `Install ${providers[binary]![0]}`,
          why: `the "${name}" script calls ${binary}, which a clean install does not provide`,
          how: `${install} ${providers[binary]![0]}, configure it, then run ${manager(snapshot, dir)} run ${name}`
        }
      })
  }
  return notes
}

// Actions that prepare or publish. Anything else may run a check that cannot be seen from here.
const plain =
  /^(actions\/(checkout|setup-[\w-]+|cache|upload-artifact|download-artifact)|pnpm\/action-setup|android-actions\/setup-android|softprops\/action-gh-release|docker\/(login|setup-buildx|setup-qemu|build-push|metadata)-action)@/u
const linters = /^(eslint|biome|oxlint|tslint|standard|xo)$/u
const testers = /^(jest|vitest|karma|mocha|ava|playwright|cypress)$/u
// Commands known not to run a project's lint or tests. Any other one may, so nothing is claimed then.
const harmless =
  /^(echo|printf|cd|mkdir|rm|cp|mv|ls|cat|sed|awk|grep|cut|head|tail|tee|base64|chmod|chown|ln|touch|export|set|unset|exit|return|true|false|test|\[\[?|fi|done|esac|for|read|sleep|date|pwd|which|command|wget|curl|git|tar|unzip|zip|gzip|yes|jq|find|apt|apt-get|sdkmanager|cap|prisma|nest|tsc|vite|webpack|prettier|0)$/u
const installs = /^(ci|install|i|add|audit|publish|--version|-v|config|cache)$/u
const depth = 32

interface Seen {
  lint: boolean
  test: boolean
  hidden: boolean
}
/** The command a package runner was asked for, without the runner. */
function direct(words: string[]): string[] {
  if (words[0] === 'npx') return words.slice(1)
  const runs = /^(pnpm|yarn)$/u.test(words[0]!) && /^(exec|dlx)$/u.test(words[1] ?? '')
  return runs ? words.slice(2) : words
}
/** Follows package scripts, from every manifest of the project, as far as the files allow. */
function follow(
  line: string,
  scripts: Map<string, string[]>,
  seen: Seen,
  visited: Set<string>,
  level = 0
): void {
  if (level > depth || line.includes('<<')) {
    seen.hidden = true
    return
  }
  for (const command of commands(line)) {
    const words = direct(command)
    if (!words.length) continue
    // A path through a variable is known by its last part; a command that is only a variable is not.
    const written = words[0]!.replace(/["']/gu, '')
    const first = written.startsWith('./') ? written : written.slice(written.lastIndexOf('/') + 1)
    const second = words[1] ?? ''
    if (second !== 'install') {
      if (words.some((word) => linters.test(word)) || /^(ng|nx|next) lint$/u.test(first + ' ' + second))
        seen.lint = true
      if (
        words.some((word) => testers.test(word)) ||
        /^(ng|nx|node) (test|--test)$/u.test(first + ' ' + second)
      )
        seen.test = true
    }
    if (/^(npm|pnpm|yarn)$/u.test(first)) {
      const asked = second === 'run' ? (words[2] ?? '') : second
      const called = words.slice(1).find((word) => scripts.has(word))
      // npm keeps these names for itself; Yarn and pnpm run a script that takes one of them.
      if (installs.test(second) && (first === 'npm' || !scripts.has(second))) continue
      if (/lint/u.test(asked)) seen.lint = true
      if (/test|spec|e2e/u.test(asked)) seen.test = true
      if (!called) seen.hidden = true
      else if (!visited.has(called)) {
        visited.add(called)
        for (const text of scripts.get(called)!) follow(text, scripts, seen, visited, level + 1)
      }
    } else if (/^gradlew?$/u.test(first.replace('./', ''))) {
      if (words.slice(1).some((word) => /lint|test|check|build/iu.test(word))) seen.hidden = true
    } else if (first === 'ng') {
      if (!/^(build|serve|version|lint|test)$/u.test(second)) seen.hidden = true
    } else if (!linters.test(first) && !testers.test(first) && !harmless.test(first)) seen.hidden = true
  }
}

// A script of an installed package, a fixture or an example is not one the project runs.
const aside = /(^|\/)(node_modules|tests?|__\w+__|fixtures?|examples?|demos?)\//u

function ciNotes(snapshot: Snapshot): Note[] {
  const scripts = new Map<string, string[]>()
  for (const [path, manifest] of snapshot.files)
    if (/(^|\/)package\.json$/u.test(path) && !path.includes('node_modules/'))
      for (const [name, text] of Object.entries(data(manifest['scripts'])))
        if (typeof text === 'string') scripts.set(name, [...(scripts.get(name) ?? []), text])
  const seen: Seen = { lint: false, test: false, hidden: false }
  const gates: string[] = []
  // Workflows a step could be added to: they run on pull requests, with the code of the change.
  const onPullRequest: { path: string; checks: boolean; installs: boolean }[] = []
  for (const [path, document] of snapshot.files) {
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/u.test(path)) continue
    const on = document['on']
    const triggers = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(data(on))
    // A push filtered to tags alone publishes; it does not gate a change.
    const push = data(data(on)['push'])
    const tagsOnly =
      (push['tags'] !== undefined || push['tags-ignore'] !== undefined) &&
      push['branches'] === undefined &&
      push['branches-ignore'] === undefined
    const gating = triggers.some(
      (t) => t === 'pull_request' || t === 'pull_request_target' || (t === 'push' && !tagsOnly)
    )
    if (!gating) continue
    gates.push(path)
    const own: Seen = { lint: false, test: false, hidden: false }
    const visited = new Set<string>()
    let installed = false
    for (const job of Object.values(data(document['jobs'])).map(data)) {
      if (job['uses'] !== undefined) own.hidden = true
      for (const step of (Array.isArray(job['steps']) ? job['steps'] : []).map(data)) {
        const used = step['uses']
        if (typeof used === 'string') {
          if (/lint/iu.test(used)) own.lint = true
          if (/test|cypress|playwright/iu.test(used)) own.test = true
          if (!plain.test(used)) own.hidden = true
        }
        const run = step['run']
        if (typeof run !== 'string') continue
        if (/\b(npm (ci|install|i)|(pnpm|yarn|bun) (install|i))\b|^\s*yarn\s*$/mu.test(run)) installed = true
        follow(run, scripts, own, visited)
      }
    }
    seen.lint ||= own.lint
    seen.test ||= own.test
    seen.hidden ||= own.hidden
    // `pull_request_target` runs the base branch with its secrets: nothing is added there.
    // Nor is a workflow that only some files start.
    const filter = data(data(on)['pull_request'])
    const filtered = filter['paths'] !== undefined || filter['paths-ignore'] !== undefined
    if (triggers.includes('pull_request') && !filtered)
      onPullRequest.push({ path, checks: own.lint || own.test, installs: installed })
  }
  const note = (text: string, capability: string, files: string[], step: Step): Note => ({
    state: 'Not found',
    project: '',
    layer: 3,
    capability,
    text,
    files,
    step
  })
  const exists = [...snapshot.files.keys()].some((path) => /^\.github\/workflows\//u.test(path))
  if (!gates.length)
    return [
      note('workflow on push or pull request', 'verification.ci', ['.github/workflows'], {
        rank: 1,
        title: 'Check every change automatically',
        why: 'no GitHub workflow was found that runs on a push or a pull request',
        how: exists
          ? 'add the pull_request trigger to the workflow that checks the code, or add a new workflow for it'
          : 'add a workflow in .github/workflows that runs on pull_request: install, lint, test and build'
      })
    ]
  if (seen.hidden) return []
  gates.sort()
  // The workflow that already checks or installs; otherwise none is named.
  const candidates = [...onPullRequest].sort((a, b) => (a.path < b.path ? -1 : 1))
  const workflow =
    (candidates.find((c) => c.checks) ?? candidates.find((c) => c.installs))?.path ??
    'a workflow that runs on pull_request and installs the dependencies'
  const run = manager(snapshot, '.')
  const add = (name: 'lint' | 'test'): string => {
    const owners = [...snapshot.files]
      .filter(([path]) => /(^|\/)package\.json$/u.test(path) && !aside.test(path))
      .filter(([, manifest]) => typeof data(manifest['scripts'])[name] === 'string')
      .map(([path]) => (path === 'package.json' ? '.' : path.slice(0, -'/package.json'.length)))
      .sort()
    if (!owners.length)
      return `add a "${name}" script to package.json, then a step that runs it in ${workflow}`
    const where = snapshot.files.has('package.json') && owners.includes('.') ? '' : ` in ${owners[0]!}`
    return `once "${run} run ${name}" passes${where} on your machine, add a step that runs it in ${workflow}`
  }
  return [
    ...(seen.test
      ? []
      : [
          note('test step in CI', 'verification.ci', gates, {
            rank: 1,
            title: 'Run the tests in CI',
            why: 'a change that breaks them can be merged unnoticed',
            how: add('test')
          })
        ]),
    ...(seen.lint
      ? []
      : [
          note('lint step in CI', 'verification.ci', gates, {
            rank: 1.5,
            title: 'Run lint in CI',
            why: 'no workflow that runs on a push or a pull request does',
            how: add('lint')
          })
        ])
  ]
}

// Modules a runner configuration may load that cannot set a threshold.
const known =
  /^(path|node:[\w/]+|vite|vitest(\/config)?|karma-[\w-]+|@angular-devkit\/build-angular(\/plugins\/karma)?|@vitejs\/[\w-]+|@analogjs\/[\w/-]+)$/u

const thresholds: Record<string, string> = {
  jest: 'add coverageThreshold to the jest configuration, starting from what "jest --coverage" reports',
  vitest: 'add test.coverage.thresholds to the Vitest configuration, starting from the current numbers',
  karma: 'add coverageReporter.check.global to the Karma configuration, starting from the current numbers'
}

/** The runner the test script calls, or the only one declared; otherwise no file or key is named. */
function coverageHow(manifest: Data): string {
  const script = String(data(manifest['scripts'])['test'] ?? '')
  const declaredRunners = Object.keys(thresholds).filter((r) =>
    sections.some((s) => Object.hasOwn(data(manifest[s]), r))
  )
  const called = Object.keys(thresholds).find((r) =>
    new RegExp('(^|[\\s/])' + r + '(\\s|$)', 'u').test(script)
  )
  const runner = called ?? (declaredRunners.length === 1 ? declaredRunners[0] : undefined)
  return runner
    ? thresholds[runner]!
    : "add a coverage threshold to the test runner's configuration, starting from the current numbers"
}

function coverageNotes(snapshot: Snapshot, dir: string): Note[] {
  const file = within(dir, 'package.json')
  const manifest = snapshot.files.get(file)
  const runners = ['jest', 'vitest', 'karma']
  if (!manifest || !runners.some((r) => sections.some((s) => Object.hasOwn(data(manifest[s]), r)))) return []
  const places = new Set([dir, '.'])
  const config =
    /^((jest|vitest|vite)\.(config|workspace)[\w.-]*|karma[\w.-]*\.conf\.[cm]?[jt]s|\.nycrc(\.json)?|\.c8rc(\.json)?|angular\.json|project\.json)$/u
  const looked = new Map<string, string>()
  for (const at of places) {
    const own = snapshot.files.get(within(at, 'package.json'))
    if (own)
      looked.set(
        within(at, 'package.json'),
        JSON.stringify([own['jest'], own['c8'], own['nyc'], own['scripts']])
      )
  }
  const read = (path: string): boolean => {
    const cut = path.lastIndexOf('/')
    return places.has(cut < 0 ? '.' : path.slice(0, cut)) && config.test(path.slice(cut + 1))
  }
  for (const [path, text] of snapshot.texts) if (read(path)) looked.set(path, text)
  for (const [path, document] of snapshot.files) if (read(path)) looked.set(path, JSON.stringify(document))
  const all = [...looked.values()].join('\n')
  // A threshold, or a setting that could bring one from a file or a package that was not read.
  const imported = [...all.matchAll(/(?:require\(|from|import\()\s*['"]([^'"\n]+)['"]/gu)]
  const scripts = JSON.stringify(data(manifest['scripts']))
  if (
    /threshold|check-coverage|\bcheck\s*:|preset|extends|mergeConfig|\.\.\.[\w(]|--config[=\s"]/iu.test(
      all
    ) ||
    imported.some((match) => !known.test(match[1]!)) ||
    // Their settings live in files that are not read, or in one named on the command line.
    /\b(nyc|c8)\b|\s-c[=\s]/u.test(scripts) ||
    ['nyc', 'c8'].some((tool) => sections.some((s) => Object.hasOwn(data(manifest[s]), tool)))
  )
    return []
  // A builder may name a configuration elsewhere: one that was not read could hold a threshold.
  const named = [...all.matchAll(/"(?:karmaConfig|runnerConfig|jestConfig|configFile)":"([^"]+)"/gu)]
  if (named.some((match) => !looked.has(match[1]!.replace(/^\.\//u, '')))) return []
  // `true` asks the builder to search for a configuration under its own names.
  if (all.includes('"runnerConfig":true')) return []
  // An Angular project has angular.json; it is only worth naming when it mentions coverage.
  const files = [...looked.keys()].filter(
    (p) => !/(angular|project)\.json$/u.test(p) || /coverage/iu.test(looked.get(p)!)
  )
  return [
    {
      state: 'Not found',
      project: dir,
      layer: 2,
      capability: 'quality.test-coverage',
      text: 'coverage threshold',
      files: files.sort(),
      step: {
        rank: 3,
        title: 'Set a minimum test coverage',
        why: 'without one, coverage can fall and nothing fails',
        how: coverageHow(manifest)
      }
    }
  ]
}

/**
 * Documents are searched for by name over every file, and by heading by the audit: the report drops
 * a note here when the audit saw the document.
 */
function documentNotes(snapshot: Snapshot): Note[] {
  const paths = [...snapshot.texts.keys(), ...snapshot.markers].filter((path) => !aside.test(path))
  const missing = (
    capability: string,
    exists: boolean,
    text: string,
    where: string,
    step: Omit<Step, 'rank'>
  ): Note[] =>
    exists
      ? []
      : [
          {
            state: 'Not found',
            project: '',
            layer: 4,
            capability,
            text,
            files: [where],
            step: { rank: 5, ...step }
          }
        ]
  const named = (name: RegExp): boolean => paths.some((path) => name.test(path))
  // In doubt the document exists: a folder, a file or a heading that speaks of architecture will do.
  const architecture =
    named(
      /(architecture|arquitetura)[^/]*\.(mdx?|markdown|rst|adoc|asciidoc|txt|org|pdf|png|jpe?g|svg|drawio|html)$/i
    ) ||
    named(/(^|\/)(architecture|arquitetura)$|\.(puml|mmd)$/i) ||
    [...snapshot.directories].some(
      (dir) =>
        !aside.test(dir + '/') &&
        /(^|\/)([^/]*(architecture|arquitetura)[^/]*|adrs?|decisions)(\/|$)/i.test(dir)
    ) ||
    [...snapshot.texts].some(
      ([path, content]) => !aside.test(path) && /\.md$/i.test(path) && headsArchitecture(content)
    )
  return [
    ...missing(
      'documentation.readme',
      named(/^(docs\/|\.github\/)?readme([_-][\w-]+)?(\.[a-z]+)?$/i),
      'README',
      'the root, docs, .github',
      {
        title: 'Write a README',
        why: 'nothing says what this is and how to run it',
        how: 'add README.md with what the project does and the commands to install, test and run it'
      }
    ),
    ...missing(
      'documentation.architecture',
      architecture,
      'architecture document',
      'file and folder names, Markdown headings',
      {
        title: 'Write down the architecture',
        why: 'a change has no record of the structure it should keep',
        how: 'add ARCHITECTURE.md with the parts of the system and which may depend on which'
      }
    ),
    ...missing(
      'documentation.agent-instructions',
      named(
        /(^|\/)(AGENTS?\.md|CLAUDE\.md|GEMINI\.md|\.cursorrules|\.windsurfrules|copilot-instructions\.md|[^/]+\.instructions\.md|[^/]+\.mdc)$/i
      ),
      'instructions for agents',
      'AGENTS.md, CLAUDE.md, Copilot and Cursor files',
      {
        title: 'Write instructions for agents',
        why: 'an assistant has to guess the commands and the rules',
        how: 'add AGENTS.md with how to build and test, and what a change must not do'
      }
    )
  ]
}

/** A Markdown heading, of either style, that speaks of architecture. */
function headsArchitecture(text: string): boolean {
  const lines = text.split('\n')
  const about = /architecture|arquitetura/i
  return lines.some(
    (line, i) =>
      about.test(line) && (/^ {0,3}#{1,6}\s/.test(line) || /^ {0,3}(=+|-+)\s*$/.test(lines[i + 1] ?? ''))
  )
}

export function notes(snapshot: Snapshot, workspace: Workspace): Note[] {
  // With anything left unread, a claim of absence or of breakage is not safe.
  const probesOnly = [...snapshot.blocked].every((path) => path.split('/').includes('node_modules'))
  if ([...snapshot.issues].some((c) => !c.startsWith('invalid-key:') && !(c === 'unsafe-path' && probesOnly)))
    return []
  const dirs = workspace.projects.map((p) => p.relativePath as string)
  if (!dirs.includes('.')) dirs.unshift('.')
  const javascript = dirs.filter(
    (dir) => snapshot.files.has(within(dir, 'package.json')) && !aside.test(dir + '/')
  )
  if (!javascript.length) return documentNotes(snapshot)
  const npm = !otherManager(snapshot)
  return [
    ...javascript.flatMap((dir) => [...(npm ? broken(snapshot, dir) : []), ...coverageNotes(snapshot, dir)]),
    ...ciNotes(snapshot),
    ...documentNotes(snapshot)
  ]
}

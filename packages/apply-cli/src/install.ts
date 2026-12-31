// SPDX-License-Identifier: MPL-2.0
/** How a person accepts a unit that installs a package: once for the registries, once for the change. */
import {
  discardInstall,
  inspectInstall,
  installResolved,
  prepareInstall,
  type Npm,
  type Resolution
} from '@eft/apply'
import type { ChangePlan } from '@eft/core'
import { findNpm, knownNpm, runNpm, sandboxProgram } from '@eft/sandbox'

export interface Installer {
  /** Why nothing can be installed on this machine, or null. */
  unavailable(): string | null
  readonly npm: Npm
}
export const sandboxed: Installer = {
  unavailable() {
    const found = sandboxProgram()
    if ('reason' in found) return found.reason
    return knownNpm(findNpm()?.version ?? '0.0.0') ? null : 'npm-unknown'
  },
  npm: (call) => runNpm(call)
}

type Operation = ChangePlan['content']['operations'][number]
export type Dependency = Extract<Operation['effect'], { kind: 'add-dependency' }>
export const dependencyOf = (unit: readonly Operation[]): Dependency | undefined =>
  unit.map((o) => o.effect).find((effect) => effect.kind === 'add-dependency')

const printable = (text: string): string => text.replace(/[\p{Cc}\p{Cf}]/gu, '?')
const folderOf = (path: string): string => (path === 'package.json' ? '' : path.slice(0, -'/package.json'.length))

/** What a person runs when EFT does not install. */
export const byHand = ({ path, name, version }: Dependency): string => {
  const folder = folderOf(path)
  // The folder is named by the project, which may be anyone's: it reaches the shell as one word.
  const word = /^[\w@./-]+$/u.test(folder) ? folder : `'${printable(folder).replaceAll("'", `'\\''`)}'`
  return `npm install --save-dev --save-exact ${name}@${version}` + (folder ? ` --workspace=${word}` : '')
}

interface Talk {
  out(text: string): void
  ask(question: string): Promise<string>
}
export interface InstallAnswer {
  readonly state: 'installed' | 'declined' | 'unavailable' | 'failed' | 'indeterminate'
  readonly reason?: string
}

const lastLines = (output: string): string[] =>
  output.trimEnd().split('\n').slice(-20).map((line) => '  | ' + printable(line))

function shownResolution(resolution: Resolution): string[] {
  const { manifest, name, version, changes } = resolution
  return [
    '',
    `${printable(manifest.path)}: "devDependencies" gains ${printable(`"${name}": "${version}"`)}.`,
    'package-lock.json and node_modules change as follows:',
    ...changes.map(({ location, from, to }) =>
      from === null
        ? `  + ${printable(location)} ${printable(to!)}`
        : to === null
          ? `  - ${printable(location)} ${printable(from)}`
          : `  ~ ${printable(location)} ${printable(from)} -> ${printable(to)}`
    ),
    'No production dependency changes version, and no install script is run.'
  ]
}

/** Both questions and the installation between them. It changes nothing before the second yes. */
export async function install(
  root: string,
  record: string,
  dependency: Dependency,
  installer: Installer,
  io: Talk
): Promise<InstallAnswer> {
  const project = inspectInstall(root)
  if ('refusal' in project) return { state: 'unavailable', reason: project.refusal }
  const missing = installer.unavailable()
  if (missing) return { state: 'unavailable', reason: missing }
  io.out(
    [
      '',
      `To add ${dependency.name}@${dependency.version}, EFT first resolves it apart, on a copy of`,
      `${project.manifests.size} package.json file(s) and the lockfile. It contacts, with your dependency list:`,
      ...project.registries.map((url) => '  ' + printable(url)),
      'npm runs in a sandbox, with no script and nothing of your files but that copy.'
    ].join('\n')
  )
  if ((await io.ask('Type "yes" to contact them: ')) !== 'yes') return { state: 'declined' }
  const prepared = await prepareInstall({ root, record, dependency }, installer.npm)
  if ('refusal' in prepared) return { state: 'unavailable', reason: prepared.refusal }
  if ('failed' in prepared) {
    const { failed } = prepared
    for (const line of lastLines(failed.output)) io.out(line)
    return { state: 'unavailable', reason: failed.state === 'unavailable' ? failed.reason : 'npm-failed' }
  }
  const { resolution } = prepared
  for (const line of shownResolution(resolution)) io.out(line)
  io.out(
    'Undo puts the two files back and installs them again without network. node_modules is not restored byte for byte.'
  )
  if ((await io.ask('Type "install" to continue: ')) !== 'install') {
    discardInstall(record, resolution)
    return { state: 'declined' }
  }
  const result = await installResolved({ root, record, resolution }, { npm: installer.npm })
  if (result.output) for (const line of lastLines(result.output)) io.out(line)
  if (!result.recorded) io.out('The record could not be completed.')
  return { state: result.state, ...(result.reason ? { reason: result.reason } : {}) }
}

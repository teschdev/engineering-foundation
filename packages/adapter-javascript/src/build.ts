// SPDX-License-Identifier: MPL-2.0
import { local, record, type Observer, type View } from '@eft/adapter-repository'

interface Target {
  file: string
  name: string
  target: Record<string, unknown>
}
export function build(view: View, out: Observer, targets: readonly Target[]): void {
  const file = local(view.root, 'package.json')
  const script = record(view.files.get(file)?.scripts).build
  if (script !== undefined) {
    const recognized =
      typeof script === 'string' && /^(tsc|ng build|nx build|vite build|webpack)(\s|$)/.test(script)
    out.fact(file, 'build-script', { recognized }, 'configuration', 'scripts.build')
    if (recognized) out.control('present', 'configured')
    else out.limit('unknown-build-script')
  }
  for (const { name, file, target } of targets) {
    if (name !== 'build') continue
    const builder = target.builder ?? target.executor
    const declared = typeof builder === 'string' && /^@?[\w.-]+(?:\/[\w.-]+)?:[\w.-]+$/.test(builder)
    out.fact(file, 'build-target', { declared }, 'configuration', 'build')
    if (declared) out.control('present', 'configured')
    else out.limit('invalid-builder')
  }
}

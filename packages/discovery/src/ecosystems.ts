// SPDX-License-Identifier: MPL-2.0
import type { Marker } from '@eft/infrastructure'

export interface Ecosystem extends Marker {
  id: string
  name: string
}

const named = (...names: string[]) => (name: string): boolean => names.includes(name)

// To recognize another ecosystem, add one entry here and one case in
// tests/ecosystems.test.ts. Presence proves only that the manifest exists.
export const ecosystems: readonly Ecosystem[] = [
  { id: 'dotnet', name: '.NET', matches: (name) => /\.(csproj|fsproj)$/.test(name), skip: ['bin', 'obj'] },
  { id: 'go', name: 'Go', matches: named('go.mod'), skip: ['vendor'] },
  { id: 'java', name: 'JVM', matches: named('pom.xml', 'build.gradle', 'build.gradle.kts'), skip: ['target', '.gradle'] },
  { id: 'php', name: 'PHP', matches: named('composer.json'), skip: ['vendor'] },
  { id: 'python', name: 'Python', matches: named('pyproject.toml', 'requirements.txt', 'setup.py'), skip: ['.venv', 'venv'] },
  { id: 'ruby', name: 'Ruby', matches: named('Gemfile'), skip: ['vendor'] },
  { id: 'rust', name: 'Rust', matches: named('Cargo.toml'), skip: ['target'] }
]

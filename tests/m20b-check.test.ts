// SPDX-License-Identifier: MPL-2.0
import { describe, expect, test } from 'vitest'
import {
  lockedPackages,
  manifestFolders,
  packageChanges,
  refuseChanges,
  refuseProject,
  registriesFrom,
  type Locked,
  type ProjectState
} from '../packages/core/src/index.js'

/** M20B, part 6: what may be installed, and into what. */
const from = (name: string, version: string): Record<string, unknown> => ({
  version,
  resolved: `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`,
  integrity: `sha512-${name}${version}`
})
const packages: Locked = {
  '': { dependencies: { a: '1.0.0' }, devDependencies: { b: '1.0.0' } },
  'node_modules/a': from('a', '1.0.0'),
  'node_modules/b': { ...from('b', '1.0.0'), dev: true },
  'node_modules/other-system': { ...from('other-system', '1.0.0'), optional: true, dev: true },
  'libs/x': { dependencies: {} },
  'node_modules/x': { link: true, resolved: 'libs/x' }
}
const state = (change: Partial<ProjectState> = {}): ProjectState => ({
  packages,
  manifests: new Map<string, unknown>([
    ['', { dependencies: { a: '1.0.0' }, devDependencies: { b: '1.0.0' } }],
    ['libs/x', { name: 'x' }]
  ]),
  installed: {
    packages: new Map([
      ['node_modules/a', '1.0.0'],
      ['node_modules/b', '1.0.0']
    ]),
    links: new Set(['node_modules/x'])
  },
  registries: ['https://registry.npmjs.org/'],
  otherManager: false,
  patches: false,
  ...change
})

describe('the project as it is', () => {
  test('may be installed into when the lockfile, the manifests and the folders agree', () => {
    expect(refuseProject(state())).toBeNull()
    expect(manifestFolders(packages)).toEqual(['', 'libs/x'])
    expect(lockedPackages({ lockfileVersion: 3, packages })).toEqual({ packages })
  })

  test.each<[string, Partial<ProjectState>]>([
    ['other-package-manager', { otherManager: true }],
    ['other-package-manager', { manifests: new Map([['', { packageManager: 'pnpm@9.0.0' }]]) }],
    ['patched-packages', { patches: true }],
    ['lockfile-disagrees', { manifests: new Map([['', { dependencies: { a: '2.0.0' } }]]) }],
    ['outside-registry', { packages: { ...packages, 'node_modules/a': { version: '1.0.0', resolved: 'git+ssh://git@x/a.git' } } }],
    ['outside-registry', { packages: { ...packages, 'node_modules/a': { version: '1.0.0', resolved: 'https://elsewhere.invalid/a.tgz' } } }],
    ['not-installed-as-locked', { installed: { packages: new Map([['node_modules/a', '1.0.1']]), links: new Set() } }],
    ['not-installed-as-locked', { installed: { packages: new Map(), links: new Set(['node_modules/x']) } }],
    ['unnamed-package', { installed: { packages: new Map([...state().installed.packages, ['node_modules/c', '1.0.0']]), links: new Set(['node_modules/x']) } }],
    ['unnamed-package', { installed: { packages: state().installed.packages, links: new Set(['node_modules/x', 'node_modules/linked']) } }]
  ])('is refused: %s', (reason, change) => {
    expect(refuseProject(state(change))).toBe(reason)
  })

  test('is refused when its lockfile is missing, old or points outside', () => {
    expect(lockedPackages(null)).toEqual({ refusal: 'no-lockfile' })
    expect(lockedPackages({ lockfileVersion: 2, packages })).toEqual({ refusal: 'lockfile-version' })
    for (const resolved of ['../x', '/x', 'a/../../x'])
      expect(manifestFolders({ 'node_modules/x': { link: true, resolved } })).toEqual({
        refusal: 'local-dependency-outside'
      })
  })
})

describe('the registries', () => {
  test('are the only thing carried over from the project configuration', () => {
    const npmrc = [
      '; comment',
      'git=./evil.sh',
      'node-options=--require ./x.js',
      'registry=https://mirror.example/npm',
      '@scope:registry="https://other.example/"',
      'legacy-peer-deps=true',
      'ignore-scripts=false'
    ].join('\n')
    expect(registriesFrom(npmrc)).toEqual({
      userConfig:
        'registry=https://mirror.example/npm/\n@scope:registry=https://other.example/\nlegacy-peer-deps=true\n',
      registries: ['https://mirror.example/npm/', 'https://other.example/']
    })
    expect(registriesFrom(null)).toEqual({ userConfig: '', registries: ['https://registry.npmjs.org/'] })
  })
  test.each([
    ['//registry.npmjs.org/:_authToken=abc', 'registry-needs-credential'],
    ['_auth=abc', 'registry-needs-credential'],
    ['registry=${MIRROR}', 'registry-unreadable'],
    ['registry=https://user:secret@mirror.example/', 'registry-unreadable'],
    ['registry=file:///tmp/r', 'registry-unreadable']
  ])('%s is refused', (npmrc, refusal) => {
    expect(registriesFrom(npmrc)).toEqual({ refusal })
  })
})

describe('what an installation changes', () => {
  const added: Locked = { ...packages, 'node_modules/c': { ...from('c', '2.0.0'), dev: true } }
  const registries = ['https://registry.npmjs.org/']
  test('is listed by folder, and a development package may be added', () => {
    expect(packageChanges(packages, added)).toEqual([
      { location: 'node_modules/c', name: 'c', from: null, to: '2.0.0' }
    ])
    expect(refuseChanges(packages, added, registries)).toBeNull()
  })
  test.each<[string, Locked]>([
    ['production-changes', { ...added, 'node_modules/a': from('a', '1.0.1') }],
    ['production-changes', { ...added, 'node_modules/c': from('c', '2.0.0') }],
    ['install-script', { ...added, 'node_modules/c': { ...from('c', '2.0.0'), dev: true, hasInstallScript: true } }],
    ['outside-registry', { ...added, 'node_modules/c': { version: '2.0.0', dev: true, resolved: 'https://elsewhere.invalid/c.tgz' } }],
    ['outside-registry', { ...added, 'node_modules/b': { ...from('b', '1.0.0'), dev: true, integrity: 'sha512-other' } }]
  ])('is refused: %s', (reason, after) => {
    expect(refuseChanges(packages, after, registries)).toBe(reason)
  })
  test('a package said to be inside another still has its address checked', () => {
    const hidden = { version: '2.0.0', dev: true, inBundle: true, resolved: 'git+ssh://git@x/c.git' }
    expect(refuseProject(state({ packages: { ...packages, 'node_modules/b': hidden } }))).toBe('outside-registry')
    expect(refuseChanges(packages, { ...added, 'node_modules/c': hidden }, registries)).toBe('outside-registry')
  })
  test('production packages may move, keeping their versions', () => {
    const moved: Locked = { ...added }
    delete (moved as Record<string, unknown>)['node_modules/a']
    ;(moved as Record<string, unknown>)['node_modules/c/node_modules/a'] = from('a', '1.0.0')
    expect(refuseChanges(packages, moved, registries)).toBeNull()
  })
})

// SPDX-License-Identifier: MPL-2.0
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { createChangePlanner } from '../packages/assessment/src/index.js'
import { insertedBytes, type ChangePlan } from '../packages/core/src/index.js'

const planner = createChangePlanner(JSON.parse(readFileSync('schemas/v1/domain.schema.json', 'utf8')))
const created: string[] = []
afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true })
})

// Synthetic files in the shape the Angular CLI generates them with strict mode off.
const header = '/* To learn more see: https://angular.dev */\n'
const options = [
  '  "compileOnSave": false,',
  '  "compilerOptions": {',
  '    "target": "ES2022"',
  '  },',
  '  "angularCompilerOptions": {',
  '    "enableI18nLegacyMessageIdFormat": false',
  '  }'
].join('\n')
const single = header + '{\n' + options + '\n}\n'
const solution =
  header +
  '{\n' +
  options +
  ',\n  "files": [],\n  "references": [\n    { "path": "./tsconfig.app.json" }\n  ]\n}\n'

interface Setup {
  angular: string
  typescript: string
  config?: string
  proven?: boolean
}
function project({ angular, typescript, config = single, proven = true }: Setup): string {
  const root = mkdtempSync(join(tmpdir(), 'eft-ng-'))
  created.push(root)
  const versions = { '@angular/core': angular, '@angular/compiler-cli': angular, typescript }
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'app', dependencies: versions }),
    'angular.json': JSON.stringify({
      version: 1,
      projects: {
        app: {
          projectType: 'application',
          root: '',
          sourceRoot: 'src',
          architect: { build: { options: { tsConfig: 'tsconfig.app.json' } } }
        }
      }
    }),
    'tsconfig.json': config,
    'tsconfig.app.json': header + '{ "extends": "./tsconfig.json", "include": ["src/**/*.ts"] }\n',
    'src/main.ts': 'export const value = 1\n'
  }
  if (proven)
    files['package-lock.json'] = JSON.stringify({
      lockfileVersion: 3,
      packages: Object.fromEntries(
        Object.entries(versions).map(([name, version]) => ['node_modules/' + name, { version }])
      )
    })
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}
const plan = async (root: string): Promise<ChangePlan> =>
  (await planner.plan({ root, eftVersion: '1.0.0' })).plan

/** Plans and writes the proposed bytes until nothing is left, as repeated runs would. */
async function prepare(root: string): Promise<string[]> {
  const added: string[] = []
  for (let run = 0; run < 4; run++) {
    const [operation] = (await plan(root)).content.operations
    if (!operation || !('key' in operation.effect)) return added
    const path = join(root, operation.effect.path)
    writeFileSync(path, await insertedBytes(operation.effect, readFileSync(path)))
    added.push(operation.effect.key)
  }
  throw Error('did not settle')
}

const supported = [
  ['17.3.0', '5.4.5', single],
  ['18.2.0', '5.5.4', single],
  ['19.2.0', '5.7.3', single],
  ['20.3.0', '5.9.3', solution],
  ['21.2.0', '5.9.3', solution]
] as const

describe('Angular setup by version', () => {
  test.each(supported)(
    'Angular %s gets both settings, two lines added',
    async (angular, typescript, config) => {
      const root = project({ angular, typescript, config })
      // Which of the two comes first depends on the file's content.
      expect((await prepare(root)).sort()).toEqual([
        'angularCompilerOptions.strictTemplates',
        'compilerOptions.strict'
      ])
      const lines = readFileSync(join(root, 'tsconfig.json'), 'utf8').split('\n')
      const added = ['    "strict": true,', '    "strictTemplates": true,']
      expect(lines.filter((line) => !added.includes(line)).join('\n')).toBe(config)
      expect(lines).toHaveLength(config.split('\n').length + 2)
    }
  )
  test('reports a setting turned off on purpose as a conflict', async () => {
    const config = single
      .replace('"target"', '"strict": false,\n    "target"')
      .replace('"enableI18n', '"strictTemplates": false,\n    "enableI18n')
    const { intents } = (await plan(project({ angular: '21.2.0', typescript: '5.9.3', config }))).content
    const settings = intents.filter((i) => i.target.scope.kind === 'project')
    expect(settings.map((i) => [i.target.capabilityId, i.classification]).sort()).toEqual([
      ['angular.template-type-safety', 'conflicting'],
      ['quality.type-safety', 'conflicting']
    ])
  })
  test.each<[string, Setup, string[]]>([
    [
      'Angular 16 keeps templates as they are',
      { angular: '16.2.0', typescript: '5.1.6' },
      ['compilerOptions.strict']
    ],
    ['Angular 22 with TypeScript 6 is left alone', { angular: '22.3.0', typescript: '6.0.3' }, []],
    [
      'versions that nothing proves are left alone',
      { angular: '21.2.0', typescript: '5.9.3', proven: false },
      []
    ],
    [
      'settings turned off on purpose are kept',
      {
        angular: '21.2.0',
        typescript: '5.9.3',
        config: single
          .replace('"target"', '"strict": false,\n    "target"')
          .replace('"enableI18n', '"strictTemplates": false,\n    "enableI18n')
      },
      []
    ],
    [
      'a configuration that inherits from a package is left alone',
      {
        angular: '21.2.0',
        typescript: '5.9.3',
        config: single.replace('  "compileOnSave"', '  "extends": "@tsconfig/strictest",\n  "compileOnSave"')
      },
      []
    ]
  ])('%s', async (_name, setup, expected) => {
    const root = project(setup)
    expect(await prepare(root)).toEqual(expected)
  })
})

// SPDX-License-Identifier: MPL-2.0
export const typescript = {
  id: 'typescript',
  name: 'TypeScript',
  category: 'language',
  dependency: 'typescript',
  config: 'tsconfig.json'
}
export { resolveConfig, type Config } from './config.js'
export { circular, boundaries, source } from './graph.js'
export { configurations, strictness } from './options.js'
export { literalConfig, skipped } from './literals.js'
export { flatConfig } from './flat-config.js'

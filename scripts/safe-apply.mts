// SPDX-License-Identifier: MPL-2.0
// Runs the experimental command from the sources. It is not part of the installable package.
import { registerHooks } from 'node:module'

registerHooks({
  resolve: (specifier, context, next) =>
    next(
      // The sources name their .ts files with .js. Dependencies do not.
      specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
        ? specifier.replace(/\.js$/, '.ts')
        : specifier,
      context
    )
})
await import(new URL('../packages/apply-cli/src/bin.ts', import.meta.url).href)

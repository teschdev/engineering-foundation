// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from "node:module"

const schema: { $defs: Record<string, object> } =
  JSON.parse(await readFile('schemas/v1/domain.schema.json', 'utf8'))
for (const [name, definition] of Object.entries(schema.$defs)) {
  if (name.endsWith('Id')) Object.assign(definition, { tsType: `string & { readonly __brand: "${name}" }` })
}

// The generator's parser declarations conflict with exactOptionalPropertyTypes.
// Check the CommonJS boundary and compile the generated source under full strictness.
const generator: unknown = createRequire(import.meta.url)('json-schema-to-typescript')
if (!generator || typeof generator !== 'object' || !('compile' in generator)
  || typeof generator.compile !== 'function') throw new Error('Expected JSON Schema compiler')
const output: unknown = await generator.compile(schema, 'DomainDocument', {
  bannerComment: '// SPDX-License-Identifier: MPL-2.0\n// Generated from schemas/v1/domain.schema.json. Do not edit.',
  style: { semi: false, singleQuote: true },
  unreachableDefinitions: true
})
if (typeof output !== 'string' || !output.trim()) throw new Error('Missing generated contracts')
const path = 'packages/contracts/src/domain.generated.ts'
if (process.argv.includes('--write')) await writeFile(path, output)
else if (await readFile(path, 'utf8') !== output) throw new Error('Run corepack pnpm contracts:generate')

// Reference the existing domain exports instead of generating another domain model.
const report:object=JSON.parse(await readFile('schemas/v1/report.schema.json','utf8'),(_key:string,value:unknown):unknown=>{
 if(value && typeof value==='object' && '$ref' in value && typeof value.$ref==='string' && value.$ref.startsWith('urn:eft:domain:v1#/$defs/')){
   const name=value.$ref.split('/').at(-1)
   if(!name||!Object.hasOwn(schema.$defs,name))throw Error('Unknown report reference')
   return {tsType:'Domain.'+name}
 }
 return value
})
const generated:unknown=await generator.compile(report,'ReportDocument',{
 bannerComment:"// SPDX-License-Identifier: MPL-2.0\n// Generated from schemas/v1/report.schema.json. Do not edit.\nimport type * as Domain from '@eft/contracts'",
 style:{semi:false,singleQuote:true}
})
if(typeof generated!=='string'||!generated.trim())throw Error('Missing report types')
const destination='packages/reporting/src/report.generated.ts'
if(process.argv.includes('--write'))await writeFile(destination,generated)
else if(await readFile(destination,'utf8')!==generated)throw Error('Run corepack pnpm contracts:generate')

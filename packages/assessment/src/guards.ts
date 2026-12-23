// SPDX-License-Identifier: MPL-2.0
import { Ajv2020 } from 'ajv/dist/2020.js'
import type { AssessmentValidators } from '@eft/core'
export function domainGuards(schema: object): {
  guard: <T>(name: string) => (value: unknown) => value is T
  validators: AssessmentValidators
} {
  const ajv = new Ajv2020({ strict: true })
  ajv.addSchema(schema)
  function guard<T>(name: string): (value: unknown) => value is T {
    return ajv.compile<T>({ $ref: 'urn:eft:domain:v1#/$defs/' + name })
  }
  const validators: AssessmentValidators = {
    isDefinition: guard('CapabilityDefinition'),
    isContext: guard('AssessmentContext'),
    isCapabilityId: guard('CapabilityId'),
    isImplementationId: guard('ImplementationId'),
    isApplicabilityResult: guard('ApplicabilityResult'),
    isResult: guard('AssessmentResult'),
    isFinding: guard('Finding')
  }
  return { guard, validators }
}

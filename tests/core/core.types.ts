// SPDX-License-Identifier: MPL-2.0
import type {
  CapabilityImplementation,
  AssessmentContext,
  AssessmentResult,
  Finding
} from '../../packages/contracts/src/index.js'
declare const context: AssessmentContext
declare const current: CapabilityImplementation
declare const legacy: Omit<CapabilityImplementation, 'supports' | 'assess'> & {
  supports: (context: AssessmentContext) => boolean
  assess: (context: AssessmentContext) => Promise<AssessmentResult>
}
export const compatible: CapabilityImplementation = legacy
// @ts-expect-error Callers must handle unknown compatibility.
export const unsafe: boolean = current.supports(context)
const output = await current.assess(context)
// @ts-expect-error An operational envelope must first be narrowed.
export const unsafeOutput: AssessmentResult = output
export const result: AssessmentResult = 'result' in output ? output.result : output
export const findings: readonly Finding[] = 'result' in output ? output.findings : []

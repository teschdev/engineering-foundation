// SPDX-License-Identifier: MPL-2.0
import type { EngineeringLayer } from '@eft/contracts'
import type { View, Observer } from '@eft/adapter-repository'
export interface Check {
  id: string
  name: string
  description: string
  layer: EngineeringLayer
  adapter: string
  technology?: string
  workspaceOnly?: boolean
  inspect: (view: View, output: Observer) => void
}

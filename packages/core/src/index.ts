// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
export { createAssessmentEngine } from './assessment-engine.js'
export type {
  AssessmentEngine,
  AssessmentRequest,
  AssessmentRun,
  AssessmentValidators,
  ImplementationSelection,
  Candidate,
  CapabilityResolution,
  EngineDiagnostic,
  DiagnosticCode,
  Execution
} from './operations.js'
export { evaluatePolicy, safeInput, type PolicySupport, type Reason } from './policy.js'
export {composePlan,orderRecommendations,type PlanningSupport} from './planning.js'
export {
  canonicalJson,
  checkBaseline,
  compareBaselines,
  normalizeContent,
  sealBaseline,
  type Baseline,
  type BaselineContent,
  type BaselineDecision,
  type BaselineEvidence,
  type BaselineFinding,
  type BaselineReference,
  type BaselineRevision,
  type BaselineObservation,
  type Change,
  type Compared,
  type Comparison
} from './baseline.js'
export {
  booleanKeys,
  installable,
  classify,
  composeChanges,
  operationId,
  type Candidate as ChangeCandidate,
  type ChangeConflict,
  type ChangeSet,
  type ChangeTarget,
  type Classification,
  type Effect,
  type Intent,
  type Observed,
  type Operation
} from './change.js'
export {
  proposeBooleanInsert,
  insertedBytes,
  settingMembers,
  type InsertBlocker,
  type InsertPreview,
  type InsertProposal,
  type BooleanEffect
} from './boolean-insert.js'
export type { ModuleStyle } from './change.js'
export {
  defaultRegistry,
  lockedPackages,
  manifestFolders,
  packageChanges,
  refuseChanges,
  refuseProject,
  registriesFrom,
  type Installed,
  type Locked,
  type PackageChange,
  type ProjectState,
  type Refusal,
  type Registries
} from './install-check.js'
export {
  proposeConfigLoad,
  loadedBytes,
  loadedModules,
  type LoadEffect,
  type LoadPoints,
  type LoadPreview,
  type LoadProposal
} from './config-load.js'
export {
  documentTemplates,
  proposeDocument,
  type DocumentBlocker,
  type DocumentPreview,
  type DocumentProposal,
  type DocumentTemplate
} from './document.js'
export {
  checkPlan,
  sealPlan,
  installRisk,
  type DependencyPreview,
  type ChangePlan,
  type ChangePlanContent,
  type PlannedOperation,
  type Preview
} from './change-plan.js'
export {
  createConsentDesk,
  createRestoreDesk,
  type Consent,
  type ConsentDesk,
  type Restoration,
  type RestoreDesk
} from './consent.js'

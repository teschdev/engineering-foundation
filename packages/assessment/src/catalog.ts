// SPDX-License-Identifier: MPL-2.0
import { ci, security, required, structure, documents } from '@eft/adapter-repository'
import { lint, coverage, unitTests, build } from '@eft/adapter-javascript'
import { configPaths, templates, targets, compatibility, strictByDefault } from '@eft/adapter-angular'
import {
  boundaries,
  circular,
  strictness,
  configurations,
  literalConfig,
  skipped
} from '@eft/adapter-typescript'
import type { Check } from './check.js'

const architecture = 'code-architecture'
const catalog: Check[] = [
  {
    id: 'architecture.circular-dependencies',
    name: 'Circular Dependencies',
    description: 'Detect cycles in statically resolved module relationships.',
    layer: architecture,
    adapter: 'typescript',
    inspect: circular
  },
  {
    id: 'architecture.module-boundaries',
    name: 'Module Boundaries',
    description: 'Compare observed dependencies to declared module restrictions.',
    layer: architecture,
    adapter: 'typescript',
    inspect: boundaries
  },
  {
    id: 'architecture.structural-consistency',
    name: 'Structural Consistency',
    description: 'Compare repeated layouts and explicit structural declarations.',
    layer: architecture,
    adapter: 'repository',
    inspect: structure
  },
  {
    id: 'angular.compatibility',
    name: 'Angular Compatibility',
    description: 'Compare framework and dependency versions against supported ranges.',
    layer: architecture,
    adapter: 'angular',
    technology: 'angular',
    inspect: compatibility
  },
  {
    id: 'quality.lint',
    name: 'ESLint Configuration',
    description: 'Identify lint declarations, visible rules and severity.',
    layer: 'lint-types-tests',
    adapter: 'javascript',
    inspect: (v, o) => lint(v, o, literalConfig)
  },
  {
    id: 'quality.type-safety',
    name: 'TypeScript Strictness',
    description: 'Resolve strict compiler settings by configuration.',
    layer: 'lint-types-tests',
    adapter: 'typescript',
    technology: 'typescript',
    inspect: (v, o) => strictness(v, o, configPaths(v, o))
  },
  {
    id: 'angular.template-type-safety',
    name: 'Template Type Safety',
    description: 'Resolve template checking settings.',
    layer: 'lint-types-tests',
    adapter: 'angular',
    technology: 'angular',
    inspect: (v, o) => templates(configurations(v, o, true, configPaths(v, o)), o, strictByDefault(v))
  },
  {
    id: 'quality.unit-tests',
    name: 'Unit Testing',
    description: 'Identify unit test infrastructure and observable selection.',
    layer: 'lint-types-tests',
    adapter: 'javascript',
    inspect: (v, o) => unitTests(v, o, literalConfig, skipped)
  },
  {
    id: 'quality.test-coverage',
    name: 'Test Coverage',
    description: 'Identify measurement configuration, thresholds and existing artifacts.',
    layer: 'lint-types-tests',
    adapter: 'javascript',
    inspect: (v, o) => coverage(v, o, literalConfig)
  },
  {
    id: 'verification.build',
    name: 'Build Verification',
    description: 'Identify declared build mechanisms.',
    layer: 'verification',
    adapter: 'javascript',
    inspect: (v, o) => build(v, o, targets(v))
  },
  {
    id: 'verification.ci',
    name: 'CI Integration',
    description: 'Identify verification jobs and conditions that can suppress failures.',
    layer: 'verification',
    adapter: 'repository',
    workspaceOnly: true,
    inspect: ci
  },
  {
    id: 'verification.security',
    name: 'Security Verification',
    description: 'Identify configured security verification mechanisms.',
    layer: 'verification',
    adapter: 'repository',
    inspect: security
  },
  {
    id: 'verification.required-checks',
    name: 'Required Checks',
    description: 'Distinguish check declarations from branch obligations.',
    layer: 'verification',
    adapter: 'repository',
    workspaceOnly: true,
    inspect: required
  },
  {
    id: 'documentation.architecture',
    name: 'Architecture Documentation',
    description: 'Locate architectural records and observable references.',
    layer: 'text-instructions',
    adapter: 'repository',
    inspect: (v, o) => documents('architecture', v, o)
  },
  {
    id: 'documentation.agent-instructions',
    name: 'Agent Instructions',
    description: 'Identify scoped instructions intended for development assistants.',
    layer: 'text-instructions',
    adapter: 'repository',
    inspect: (v, o) => documents('instructions', v, o)
  },
  {
    id: 'documentation.engineering-rules',
    name: 'Engineering Guidelines',
    description: 'Locate engineering and contribution guidance.',
    layer: 'text-instructions',
    adapter: 'repository',
    inspect: (v, o) => documents('guidelines', v, o)
  }
]
export const official: readonly Check[] = Object.freeze(catalog.map((check) => Object.freeze(check)))

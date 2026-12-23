// SPDX-License-Identifier: MPL-2.0
import type { Evidence, Policy } from '@eft/contracts'
import type { Execution, Reason } from '@eft/core'

// Descriptions are exact M4 observation tags. Never interpret prose or finding severity as a verdict.
export function inspect(rule: Policy, entry: Execution, facts: readonly Evidence[]): Reason[] {
  const a = entry.result.assessment
  const complete =
    a.status === 'completed' && !a.limitations.length && facts.every((e) => !e.limitations.length)
  function tagged(tag: string, type: Evidence['type'] = 'static-analysis'): Evidence[] {
    return facts.filter((e) => e.description === tag && e.type === type)
  }
  const parameters = rule.parameters
  const id = rule.capabilityId
  const reasons: Reason[] = []
  let configured = false
  let verified = false
  switch (id) {
    case 'architecture.circular-dependencies': {
      const coverage = tagged('graph-coverage')[0]?.payload
      const cycle = tagged('cycle').some((e) => Array.isArray(e.payload?.path) && e.payload.path.length > 1)
      if (cycle && parameters.allowCycles === false) reasons.push('configuration')
      verified =
        cycle ||
        Boolean(
          complete &&
          coverage?.unresolved === 0 &&
          coverage.files === tagged('source').length &&
          coverage.edges === tagged('import').length &&
          tagged('source').length
        )
      break
    }
    case 'architecture.module-boundaries': {
      const matched = tagged('restricted-import').some((f) => typeof f.payload?.ruleSource === 'string')
      configured = tagged('literal-import-restrictions', 'configuration').some(
        (f) => typeof f.payload?.count === 'number' && f.payload.count > 0
      )
      verified = matched
      if (parameters.respectDeclaredRestrictions) {
        if (matched) reasons.push('configuration')
        else if (!complete || !configured) reasons.push('evidence')
      }
      break
    }
    case 'architecture.structural-consistency':
      configured = tagged('declared-source-layout').some((e) => e.payload?.observed === true)
      break
    case 'angular.compatibility': {
      const pairs = tagged('compatibility-pair').filter((e) => e.payload?.matrix === 1)
      const cores = tagged('angular-core', 'configuration')
      if (parameters.requireCompatibleVersions && pairs.some((e) => e.payload?.compatible === false))
        reasons.push('configuration')
      verified =
        complete &&
        cores.length > 0 &&
        cores.every((c) =>
          ['typescript', 'rxjs', 'node'].every((name) =>
            pairs.some(
              (e) =>
                e.payload?.name === name &&
                e.payload.origin === c.payload?.origin &&
                typeof e.payload.compatible === 'boolean'
            )
          )
        )
      if (parameters.requireCompatibleVersions && !verified && !reasons.length) reasons.push('evidence')
      break
    }
    case 'quality.type-safety':
    case 'angular.template-type-safety': {
      const flags = tagged(
        id === 'quality.type-safety' ? 'effective-compiler-option' : 'effective-template-option'
      ).filter((e) => typeof e.payload?.origin === 'string' && typeof e.payload.value === 'boolean')
      const sources = new Set(flags.map((f) => f.source))
      const probesOnly = a.limitations.includes('unsafe-path-probes-only')
      const incomplete = a.limitations.some(
        (code) =>
          code !== 'installed-version-unavailable' &&
          !(probesOnly && (code === 'unsafe-path' || code === 'unsafe-path-probes-only'))
      )
      const expectations = Object.entries(parameters)
      // A generic verification covers every relevant configuration, even without named flags.
      if (incomplete && (rule.expectedAssurance === 'verified' || expectations.length > 0))
        reasons.push('evidence')
      verified = flags.length > 0
      for (const [key, value] of expectations) {
        const matches = flags.filter((e) => e.payload?.key === key)
        if (matches.some((e) => e.payload?.value !== value)) reasons.push('configuration')
        if (!matches.length || [...sources].some((source) => !matches.some((e) => e.source === source)))
          reasons.push('evidence')
      }
      configured = verified
      break
    }
    case 'quality.lint':
      configured = tagged('lint-rules', 'configuration').some(
        (e) => typeof e.payload?.enabled === 'number' && e.payload.enabled > 0
      )
      break
    case 'quality.unit-tests':
      configured =
        tagged('test-script', 'configuration').some((e) => e.payload?.recognized === true) ||
        Boolean(
          tagged('test-runner', 'configuration').length && tagged('test-selection', 'configuration').length
        )
      break
    case 'quality.test-coverage': {
      const settings = tagged('coverage-settings', 'configuration')
      configured = settings.some((e) => e.payload?.enabled === true)
      if (
        settings.length &&
        settings.every((e) => e.payload?.enabled === false) &&
        !a.limitations.some((x) => x !== 'no-global-threshold-observed' && x !== 'coverage-freshness-unknown')
      )
        reasons.push('configuration')
      break
    }
    case 'verification.build':
      configured =
        tagged('build-script', 'configuration').some((e) => e.payload?.recognized === true) ||
        tagged('build-target', 'configuration').some((e) => e.payload?.declared === true)
      break
    case 'verification.ci': {
      const jobs = tagged('workflow-job', 'ci-configuration')
      const steps = tagged('workflow-step', 'ci-configuration')
      configured = jobs.some(
        (job) =>
          job.payload?.when === 'unconditional' &&
          steps.some(
            (step) =>
              step.source === job.source &&
              step.location?.startsWith(job.location + '.steps[') &&
              step.payload?.when === 'unconditional' &&
              typeof step.payload.check === 'string'
          )
      )
      if (complete && jobs.length && jobs.every((j) => j.payload?.when === 'disabled'))
        reasons.push('configuration')
      break
    }
    case 'verification.security':
      configured = tagged('security-declaration', 'configuration').some(
        (f) => typeof f.payload?.scanner === 'string' && f.payload.scanner !== 'unknown'
      )
      break
    case 'verification.required-checks':
      configured = tagged('local-check-declarations', 'ci-configuration').some(
        (f) => typeof f.payload?.jobs === 'number' && f.payload.jobs > 0
      )
      break
    default: {
      const docs = tagged('document', 'file')
      configured = docs.some((e) => e.payload?.nonempty === true)
      if (complete && docs.length && docs.every((e) => e.payload?.nonempty === false))
        reasons.push('configuration')
    }
  }
  if (
    rule.expectedAssurance === 'configured' &&
    (!configured || !['configured', 'verified', 'enforced'].includes(a.assurance))
  )
    reasons.push('evidence')
  if (rule.expectedAssurance === 'verified' && !verified) reasons.push('verification')
  if (rule.expectedAssurance === 'none' && a.availability !== 'present') reasons.push('evidence')
  return reasons
}

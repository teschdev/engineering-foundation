// SPDX-License-Identifier: MPL-2.0
import { local, record, type View, type Observer } from './view.js'

interface Job {
  source: string
  position: number
  steps: unknown[]
  suppressed: boolean
  condition: 'disabled' | 'dynamic' | 'unconditional'
  reusable: boolean
  needs: number
}
function condition(raw: unknown): Job['condition'] {
  if (raw === undefined || raw === true) return 'unconditional'
  if (raw === false || raw === 'false') return 'disabled'
  return 'dynamic'
}
function jobs(view: View, out: Observer, emitWorkflow = true): Job[] {
  const result: Job[] = []
  for (const [source, doc] of view.files) {
    if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(source)) continue
    const list = record(doc.jobs)
    const triggers =
      typeof doc.on === 'string' ? [doc.on] : Array.isArray(doc.on) ? doc.on : Object.keys(record(doc.on))
    if (
      !Object.keys(list).length ||
      !triggers.length ||
      triggers.some((item: unknown) => typeof item !== 'string' || !item.trim())
    ) {
      out.limit('invalid-workflow')
      continue
    }
    if (emitWorkflow)
      out.fact(
        source,
        'workflow',
        {
          jobs: Object.keys(list).length,
          pullRequest:
            doc.on === 'pull_request' ||
            (Array.isArray(doc.on)
              ? doc.on.includes('pull_request')
              : Object.hasOwn(record(doc.on), 'pull_request'))
        },
        'ci-configuration',
        'on'
      )
    for (const [position, key] of Object.keys(list).sort().entries()) {
      if (result.length >= 256) {
        out.limit('job-limit')
        return result
      }
      const job = record(list[key])
      const steps: unknown[] = Array.isArray(job.steps) ? job.steps : []
      const reusable = typeof job.uses === 'string'
      if (
        reusable
          ? !String(job.uses).trim() || job.steps !== undefined
          : !steps.length ||
            !job['runs-on'] ||
            steps.some((step) => {
              const data = record(step)
              return (
                (typeof data.run === 'string' && !!data.run.trim()) ===
                (typeof data.uses === 'string' && !!data.uses.trim())
              )
            })
      ) {
        out.limit('invalid-job')
        continue
      }
      if (job['continue-on-error'] !== undefined && typeof job['continue-on-error'] !== 'boolean')
        out.limit('dynamic-suppression')
      result.push({
        source,
        position,
        steps,
        reusable,
        condition: condition(job.if),
        suppressed: job['continue-on-error'] === true,
        needs: Array.isArray(job.needs) ? job.needs.length : job.needs ? 1 : 0
      })
    }
  }
  return result
}
export function ci(view: View, out: Observer): void {
  for (const { source, position, steps, reusable, condition: when, suppressed, needs } of jobs(view, out)) {
    out.fact(
      source,
      'workflow-job',
      { when, suppressed, needs, reusable },
      'ci-configuration',
      'jobs[' + position + ']'
    )
    if (suppressed) out.finding('job-allows-failure', 'risk')
    if (when === 'disabled') out.finding('disabled-job', 'risk')
    if (when === 'dynamic') out.limit('dynamic-job')
    if (reusable) out.limit('unresolved-workflow')
    for (const [index, item] of steps.entries()) {
      const step = record(item)
      const command = typeof step.run === 'string' ? step.run : ''
      const check = command.match(
        /^(?:corepack )?(?:npm|pnpm|yarn) (?:run )?(verify|lint|test|build|typecheck)$/
      )?.[1]
      const allowed = step['continue-on-error'] === true || /\|\|\s*(true|:)\s*$/.test(command)
      if (step.uses) out.limit('unresolved-action')
      if (command && !check) out.limit('opaque-command')
      if (
        condition(step.if) === 'dynamic' ||
        (step['continue-on-error'] !== undefined && typeof step['continue-on-error'] !== 'boolean')
      )
        out.limit('dynamic-step')
      out.fact(
        source,
        'workflow-step',
        { check: check ?? null, when: condition(step.if), suppressed: allowed },
        'ci-configuration',
        'jobs[' + position + '].steps[' + index + ']'
      )
      if (allowed) out.finding('step-allows-failure', 'risk')
    }
    out.control('present', 'configured')
  }
}

export function security(view: View, out: Observer): void {
  function inspect(source: string, raw: unknown, location: string): boolean {
    if (typeof raw !== 'string') return false
    const tool = raw.match(
      /^(?:(npm|pnpm|yarn) audit(?:\s|$)|(gitleaks|trivy|semgrep)(?:\s|$)|(github\/codeql-action\/analyze|gitleaks\/gitleaks-action)@)/
    )
    if (!tool) return false
    out.fact(
      source,
      'security-declaration',
      { scanner: tool[1] ? 'dependency-audit' : (tool[2] ?? tool[3] ?? 'unknown') },
      'configuration',
      location
    )
    out.control('present', 'configured')
    return true
  }
  const file = local(view.root, 'package.json')
  const scripts = record(view.files.get(file)?.scripts)
  for (const key of Object.keys(scripts).sort()) inspect(file, scripts[key], 'scripts')
  if (view.workspace)
    for (const job of jobs(view, out, false)) {
      for (const [i, step] of job.steps.entries()) {
        const data = record(step)
        if (!inspect(job.source, data.run ?? data.uses, 'jobs[' + job.position + '].steps[' + i + ']'))
          continue
        if (
          job.condition !== 'unconditional' ||
          condition(data.if) !== 'unconditional' ||
          job.suppressed ||
          data['continue-on-error']
        )
          out.limit('conditional-scanner-context')
      }
    }
  const report = local(view.root, 'security-report.json')
  if (view.files.has(report)) {
    out.fact(report, 'security-artifact', {}, 'file')
    out.limit('unverified-security-report')
  }
}

export interface ProtectionObservation {
  readonly root: string
  readonly branch: 'main'
  readonly revision: string
  readonly observedAt: string
  readonly protected: boolean
  readonly requiredChecks: number
  readonly historicalCheck?: 'pass' | 'fail'
}
export function required(view: View, out: Observer, external?: ProtectionObservation): void {
  const list = jobs(view, out)
  if (list.length)
    out.fact('.github/workflows', 'local-check-declarations', { jobs: list.length }, 'ci-configuration')
  for (const file of ['CODEOWNERS', '.github/CODEOWNERS', 'M0.md', 'CONTRIBUTING.md']) {
    if (view.texts.has(file)) out.fact(file, 'procedural-document', {}, 'file')
  }
  if (!external) {
    out.limit('remote-obligation-unknown')
    return
  }
  const { revision, observedAt, protected: protectedBranch, requiredChecks, historicalCheck } = external
  out.fact(
    'supplied-branch-observation',
    'historical-protection',
    { revision, branch: 'main', protectedBranch, requiredChecks, historicalCheck: historicalCheck ?? null },
    'external-state',
    'main',
    observedAt
  )
  out.limit('historical-state-only')
  if (!protectedBranch && requiredChecks === 0) out.finding('historical-unprotected-branch', 'risk')
}

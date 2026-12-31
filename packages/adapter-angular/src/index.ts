// SPDX-License-Identifier: MPL-2.0
export const angular = {
  id: 'angular',
  name: 'Angular',
  category: 'framework',
  dependency: '@angular/core',
  config: 'angular.json'
}

export interface AngularProject {
  root: string
  name: string
  kind: 'application' | 'library' | 'unknown'
}

export function angularProjects(config: Record<string, unknown>, issues: Set<string>): AngularProject[] {
  const projects = config.projects
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) {
    issues.add('invalid-angular-workspace')
    return []
  }
  const result: AngularProject[] = []
  for (const [name, entry] of Object.entries(projects)) {
    const project: unknown = entry
    if (!project || typeof project !== 'object' || !('root' in project) || typeof project.root !== 'string') {
      issues.add('invalid-angular-project')
      continue
    }
    const kind = 'projectType' in project ? project.projectType : undefined
    result.push({
      root: project.root || '.',
      name,
      kind: kind === 'application' || kind === 'library' ? kind : 'unknown'
    })
  }
  return result
}
export { compatibility } from './compatibility.js'
export { configPaths, templates, strictByDefault, targets, hasAngularExecutor } from './targets.js'

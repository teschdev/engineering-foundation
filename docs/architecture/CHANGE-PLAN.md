<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Change plan (M11)

A change plan lists what could change in a project, derived from a baseline. It is a
proposal: it is not consent, and nothing in EFT applies it.

- **Operations:** insert one absent boolean (`compilerOptions.strict` or
  `angularCompilerOptions.strictTemplates`) in a strict JSON file, or create one guidance
  document from a fixed template. Anything else is manual work.
- **Envelope:** `urn:eft:change-plan` 1.0.0, bound to the baseline, policy, EFT version and
  projects. `semanticId` covers the content and `digest` the whole document. Neither is a signature.
- **Preview:** one per operation, holding only fixed text, position and risk.
- **Export:** outside the inspected project, never over an existing file.

## Reading the project

`createChangePlanner` derives the inputs passively: versions, shared and inherited
configuration, and overrides in configurations that inherit the file. It writes nothing.

## Limits

- The check finds inconsistency, not authorship: someone can reseal a plan with another
  line number, project or version. Whatever applies a plan must recompute it from the files.
- The planner reads the project once for the baseline and once for the files. A change in
  between is caught only by the digest the operation is bound to.
- A passive search cannot prove that documentation is missing, so the planner creates no document.
- A configuration with a package base, or used by another directory, is left to a person.
- "Absent" means off only up to TypeScript 5 and Angular 21. The planner proposes only for those majors, proven by a lockfile or installed package.
- There is no command line, import, consent or application.

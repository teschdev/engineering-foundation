<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# Change plan (M11)

A change plan lists what could change in a project, derived from a baseline. It is a
proposal: it is not consent. Applying one is described in [safe apply](SAFE-APPLY.md).

- **Operations:** insert one absent boolean (`compilerOptions.strict` or
  `angularCompilerOptions.strictTemplates`) as one new line in a JSON file, comments kept, or create one guidance
  document from a fixed template. Anything else is manual work.
- **Replacement:** from TypeScript 6 and Angular 22, where these settings are on when not written, a written
  `false` can be replaced by `true`, changing that word alone. On earlier releases a written `false` stays a
  decision someone made, and is preserved. See [ADR-031](../adr/DECISION-REGISTER.md).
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
- Only a project's own `tsconfig.json` is edited. A configuration that cannot be read in
  full anywhere in the workspace (unusual name, unresolved base, parse error) stops every
  proposal for these settings, and one used by another directory is left to a person.
- Configurations in skipped directories such as `build` or `dist`, and ones passed to a tool
  only on its command line under an unrelated name, are not seen.
- A solution file (`"files": []`) is edited only when every configuration it references also
  extends it, and so does each one a build tool names, as the Angular CLI generates them.
- A `tsconfig.json` with comments or trailing commas is edited, one line added and no other byte
  changed. One whose first member does not start its own line is not.
- "Absent" means off only up to TypeScript 5 and Angular 21. The planner proposes only for those majors, proven by a lockfile or installed package.
- The plan itself has no import, consent or application. See [safe apply](SAFE-APPLY.md).

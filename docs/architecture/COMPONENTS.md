<!-- SPDX-License-Identifier: CC-BY-4.0 -->
# What the package contains and what it trusts

The archive holds the compiled EFT code (MPL-2.0), its schemas, `LICENSE`, `README.md` and the packages
below. `package:check` fails when this table and the archive differ in a name, a version or a license.

| Package | Version | License | What EFT uses it for |
|---|---|---|---|
| ajv | 8.20.0 | MIT | Validates data against EFT's own schemas |
| fast-deep-equal | 3.1.3 | MIT | Needed by ajv |
| fast-uri | 3.1.9 | BSD-3-Clause | Needed by ajv |
| json-schema-traverse | 1.0.0 | MIT | Needed by ajv |
| jsonc-parser | 3.3.1 | MIT | Reads JSON with comments |
| require-from-string | 2.0.2 | MIT | Needed by ajv |
| semver | 7.8.6 | ISC | Compares versions |
| typescript | 5.9.3 | Apache-2.0 | Parses configuration and source files. Only `lib/typescript.js` is shipped, with its third party notices |
| yaml | 2.8.3 | ISC | Reads YAML |

Each license file travels with its package.

## What is trusted and not isolated

EFT and these packages run in one Node process with the rights of the person who calls it. There is no
sandbox: a fault or a hostile change in any of them has those rights. What limits this today:

- The versions are fixed by the lockfile, and `package:upstream` compares every shipped file of these
  packages with the archive of the registry, whose integrity has to match the lockfile. It needs the network and is run by a
  person before a candidate.
- `package:check` fails if a listed package declares an installation script, if a package is nested in
  another, or if a JavaScript file of these packages imports a module of Node that starts processes, opens connections or loads
  code. Two are allowed by name: `inspector` in TypeScript, for its profiler, and `module` in
  require-from-string, which is what it does. Only `import` and `require` with a literal name are read: a computed name, `module.require`, or a global
  such as `fetch` or `process.getBuiltinModule`, is not seen.
- ajv generates code at run time with `new Function`. EFT gives it only schemas it ships or defines, never
  a schema read from an inspected project.
- `jsonc-parser`, TypeScript and `yaml` parse content of inspected projects, and `semver` receives version
  strings from them. TypeScript is used to build syntax trees, not to compile or run it. YAML aliases are
  refused.
- EFT's own imports are restricted package by package in `scripts/boundaries.mts`.

A parser fault reached by a hostile file is the risk that remains. Run EFT on projects you would open in
your editor, with no more rights than you need.

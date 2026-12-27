# Project discovery (M3)

Call `discover(absoluteRoot)` from `@eft/discovery` with a canonical local directory.
It returns sorted limitation codes and an optional v1 Workspace. Missing workspaces
and incomplete results require caller handling. Pass the workspace and its
workspace/project scopes to M2 with its runtime validators. See
[the integration test](../../tests/discovery.test.ts). Discovery has no capability
implementations or policy decisions.

## Data flow

The composition package supplies a fixed inventory to infrastructure and combines
pure JavaScript, TypeScript and Angular detectors. The Core and contracts remain
unchanged. Infrastructure enumerates sorted directory entries, then reads only
named manifests, lockfiles and declarative configurations. Installed packages
are probed by fixed name without enumerating node_modules. No scripts, plugins,
remote references, configuration imports or installs run.

Workspace identity is local to one invocation. Project IDs derive from relative
directories. Angular roots must match enumerated directories. Angular and Nx
project declarations at the same path share one project. Conflicting kinds yield
unknown. An Angular workspace can own multiple apps and libraries. Nx support
covers nx.json and project.json metadata only. No project graph is inferred.
A root container does not automatically become another project.

Root pnpm-workspace.yaml takes precedence over npm workspaces. At most 128
literal or single-segment wildcard patterns of 256 characters are supported.
No glob negation, recursive wildcard or nested workspace membership resolution.
Without a workspace list, nested manifests and tsconfigs are candidates and
may include examples. M4 accepts JSONC for tsconfig and angular.json. Manifests and locks
retain strict JSON syntax for JSON inputs. Ambiguous keys block the document. YAML 2.8.3 (ISC) supplies a declarative core schema.
Explicit core tags are accepted for matching collections (`!!map`, `!!seq`)
and scalars (`!!str`, `!!bool`, `!!null`, `!!int`, `!!float`). For example,
`on: !!str push` preserves the same trigger as `on: 'push'`. Tags do not
bypass string-key, depth, duplicate or number checks. Custom tags, aliases,
merge keys, warnings and malformed documents are rejected. Discovery alone leaves inheritance and plugins unresolved.
The assessment adapters resolve supported local inheritance. Discovery alone infers no Angular compatibility.

Technology signals cover JavaScript ecosystem manifests, TypeScript, Angular,
ESLint, Vitest, Nx, RxJS and related Angular packages. Simple numeric declarations and selected prereleases
are retained. The nearest lock above or at the declaring manifest owns resolution.
npm lock v2/v3 packages are checked from the project through each ancestor
up to that lock. pnpm v9 uses the lock-relative importer. Optional peer suffixes
must be complete parenthesized package names with numeric major.minor.patch
versions (1,024 characters maximum for the reference). Conflicting lock families
at the same level, invalid locks and missing entries leave resolution unknown
without fallback to a higher lock.
Installation evidence comes from the nearest observed matching package
manifest. A blocked local probe prevents fallback. Linked installations,
including common pnpm layouts, can therefore remain unknown. No resolution
algorithm, semver compatibility check or lock freshness check is performed.

## Safety and limits

Use a stable local tree. Canonical path checks, link rejection, regular-file
checks, nonblocking opens, descriptor identity checks and Linux procfs checks
reduce exposure. Concurrent hostile directory swaps, bind mounts and compromised
filesystems are outside this guarantee. Linux requires readable /proc/self/fd.
M4 refuses physical reads on other platforms pending validation. Hard-linked files and symbolic
links are skipped, even inside the root. Only portable ASCII path segments
are considered. Dependency, VCS, cache and build trees are excluded.

Traversal stops at depth 12. More than 10,000 enumerated entries discards the
partial snapshot. Reads are limited to 1 MiB per file and 8 MiB total before
parsing. These are input bounds, not CPU or heap isolation. Diagnostics use
fixed codes. Project names and relative paths are visible metadata. Treat them
as potentially sensitive when sharing results. Raw files, exception text,
absolute target paths and arbitrary dependency specifications are omitted.

## Other ecosystems

Composer, Maven, Gradle, Cargo, Python, Go, Ruby and .NET manifests are recorded by presence only. Their content is not opened, versions stay unknown and no language-specific control is implied. Repository-level checks apply. Dependency and output directories are skipped only beside a matching manifest. Python and test tool caches are always skipped. A manifest does not turn a JavaScript container or excluded package into a project. When presence-only projects would exceed 128 projects they are omitted and `ecosystem-project-limit` is reported. Manifest names with spaces or non-ASCII characters are not recognized.

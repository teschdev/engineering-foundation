# Baseline v1

A baseline records what a passive audit observed, so a later capture can be compared with it. It never waives a requirement, accepts a risk or certifies a run.

## Envelope

`format` is `urn:eft:baseline`, `version` is `1.0.0`. The file also holds `semanticId`, `digest`, `capturedAt`, an optional `revision` (`id` and `source`), `references` and `content`. Unknown fields, variants and versions are rejected. Files are limited to 8 MiB and depth 64, and duplicate keys are rejected.

## Canonical encoding

JSON without spaces in UTF-8. Object keys are ordered by UTF-16 code units, including integer-like keys. Arrays keep the order given. Members whose value is undefined are omitted.

Before hashing, these lists are ordered by the canonical encoding of their key: projects by `id`; observations by scope, capability and implementation; decisions by scope and capability; evidence and findings by their own encoding; `references` by their own encoding. `limitations` and `reasons` are ordered as strings.

- `semanticId` = `sha256:` + SHA-256 of `eft-baseline-semantic-v1`, a zero byte and the encoded `content`.
- `digest` = `sha256:` + SHA-256 of `eft-baseline-transport-v1`, a zero byte and the encoded file without `digest`.

A matching digest detects change. It does not prove who produced the file.

Clocks, evidence identifiers, `line N` locations and `lines` payload members stay out of `content`. `references` keeps the run identifiers and takes no part in comparison.

## Comparison

Entries are `equal`, `added`, `removed`, `changed` or `incomparable`.

- A different format, contracts, EFT version or policy makes everything incomparable.
- Absence is only reported as `added` or `removed` when the side without the entry had no coverage limitation.
- With different coverage, identical entries stay `equal` and differing ones are incomparable.
- Failed resolution or execution, and entries with truncated evidence, are incomparable.
- A decision is incomparable when one of its observations is.

## Limits

Evidence shared by several scopes is repeated in each observation; there is no separate record of shared inputs. A bind mount of a project subfolder is not detected by the export containment check. There is no CLI command for baselines.

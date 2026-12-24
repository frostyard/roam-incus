# Organization ADRs binding roam-incus

Decisions from [frostyard/core](https://github.com/frostyard/core/tree/main/docs/adr) that this repository follows:

- [ADR-0071](https://github.com/frostyard/core/blob/main/docs/adr/0071-hold-every-code-repository-to-one-baseline.md): the repository baseline.
- [ADR-0018](https://github.com/frostyard/core/blob/main/docs/adr/0018-org-wide-agent-instruction-and-knowledge-surfaces.md), [ADR-0029](https://github.com/frostyard/core/blob/main/docs/adr/0029-acmm-conformance-via-canonical-aliases.md), [ADR-0081](https://github.com/frostyard/core/blob/main/docs/adr/0081-store-each-correction-in-a-file-of-its-own.md): `AGENTS.md` is canonical and the other instruction files are symlinks to it; `.memory/corrections/` is the corrections inbox.
- [ADR-0019](https://github.com/frostyard/core/blob/main/docs/adr/0019-governance-as-code-and-risk-tiers.md), [ADR-0068](https://github.com/frostyard/core/blob/main/docs/adr/0068-label-pull-requests-that-touch-high-risk-paths.md), [ADR-0078](https://github.com/frostyard/core/blob/main/docs/adr/0078-sort-pull-requests-by-levels-l1-to-l4.md): risk tiers in the PR template, and `.github/risk-paths.json` with the PR triage caller.
- [ADR-0021](https://github.com/frostyard/core/blob/main/docs/adr/0021-sha-pinned-actions-and-least-privilege-ci.md): actions are pinned to commit SHAs, with least-privilege permissions.
- [ADR-0025](https://github.com/frostyard/core/blob/main/docs/adr/0025-consolidate-repository-docs-into-docs.md): one `docs/` tree in four categories.
- [ADR-0043](https://github.com/frostyard/core/blob/main/docs/adr/0043-pin-repository-tools-in-mise-and-name-the-verify-gate.md), [ADR-0044](https://github.com/frostyard/core/blob/main/docs/adr/0044-expose-the-make-gate-triad-in-every-repository.md), [ADR-0083](https://github.com/frostyard/core/blob/main/docs/adr/0083-run-the-ci-gate-locally-as-make-ci.md): tools are pinned in `mise.toml`, and `make ci` is the gate that CI runs.
- [ADR-0072](https://github.com/frostyard/core/blob/main/docs/adr/0072-write-every-readme-to-one-standard.md): `README.md` follows the README spec for the kind `extension`.
- [ADR-0089](https://github.com/frostyard/core/blob/main/docs/adr/0089-run-dependabot-version-updates-monthly-in-one-entry-per-ecosystem.md): Dependabot runs monthly, with one entry for each ecosystem.

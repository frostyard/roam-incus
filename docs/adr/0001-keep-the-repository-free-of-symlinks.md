# 0001 — Keep the repository free of symlinks

- **Status:** Proposed
- **Date:** 2026-12-23

## Context

`pi-roam plugin install git:github.com/frostyard/roam-incus` copies the whole repository and refuses it if any entry is
not a regular file or a folder: "`.cursorrules` is a link or a special file" (Pi Roam 1.11.0).

Row B1 of core's [repository baseline](https://github.com/frostyard/core/blob/main/docs/specs/repository-baseline.md)
([ADR-0029](https://github.com/frostyard/core/blob/main/docs/adr/0029-acmm-conformance-via-canonical-aliases.md))
requires `CLAUDE.md`, `GEMINI.md`, `.cursorrules` and `.github/copilot-instructions.md` as symlinks to `AGENTS.md`.

## Decision

This repository holds no symlinks. `AGENTS.md` stays the canonical instructions. `CLAUDE.md` is a regular file with one
line that includes it. The other three aliases do not exist. `make check` fails if a symlink is committed.

## Consequences

- The plugin installs from its Git address.
- Row B1 fails here until core exempts this repository.
- A tool that reads only `GEMINI.md` or `.cursorrules` gets no instructions.

# frostyard/roam-incus

A plugin for Pi Roam that makes Incus containers and virtual machines usable as machines. Start at
[docs/design/overview.md](docs/design/overview.md); managed mode's contract is
[docs/specs/managed-mode.md](docs/specs/managed-mode.md).

This file is the canonical agent instructions; `CLAUDE.md` only includes it. The repository holds no symlinks: Pi refuses
to install a plugin that has one ([ADR-0001](docs/adr/0001-keep-the-repository-free-of-symlinks.md)).

## Commands

- `make setup` installs the locked packages without running their install scripts. `make ci` runs everything CI runs:
  run it before a push.
- The tests that name a real instance stop, restore and change it. Run them only on a throwaway one, and only when the
  person you work for asked for it ([docs/testing.md](docs/testing.md)).

## Rules

- The plugin's name stays `bjk.incus`. Stored machines and the policy file's name depend on it.
- Managed mode calls only `incus query` and `incus exec`, and never enters an instance as root. A change to a call
  changes the spec's table and the tests that hold it, in the same pull request.
- An error shown to a person or an agent holds the plugin's own sentence: no Incus configuration, no credentials.
- Import Pi Roam only through `@earendil-works/pi-roam/v1` and its documented subpaths. Pi Roam and React are never in
  `dependencies`.
- No `any`. Validate only what comes from outside: Incus's answers, the policy file, a person's input.
- Each file's first line says what the file is for.
- A behavior change gets a line in `CHANGELOG.md`, and a new version in `plugin.json` and `package.json`.

## Documentation

[docs/README.md](docs/README.md) says where a document goes. Decisions of this repository get an ADR in `docs/adr/`;
org-wide ones go to frostyard/core. No host names, addresses or account names of real machines in this repository.

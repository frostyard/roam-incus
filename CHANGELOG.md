# Changelog

## Unreleased

- The repository stands on its own: license, documentation, `make ci` and CI. The plugin's behavior is unchanged.

## 0.2.0

- Managed mode: a file only root can write limits Pi to one project and one ordinary user. An instance is enrolled by
  the identity Incus reports, and Pi refuses another one under its name.
- Personal mode: commands have all of the user's groups.

## 0.1.0

- Containers and virtual machines as machines, in personal mode.

# Incus instances

Incus instances is a plugin for [Pi Roam](https://github.com/earendil-works/pi/tree/main/apps/roam) that makes Incus
containers and virtual machines usable as machines, for people whose agents should work in an instance instead of on
the computer Pi runs on.

<!-- readme-kind: extension -->
[![CI](https://github.com/frostyard/roam-incus/actions/workflows/ci.yml/badge.svg)](https://github.com/frostyard/roam-incus/actions/workflows/ci.yml)

**Status:** pre-release. Tested on Pi Roam 1.10.0 and 1.11.0 with Incus 7.7.

**Documentation:** [docs/README.md](docs/README.md)

## What it does

- **Runs work inside an instance.** An agent's tools, its terminals and Files all act in the container or VM.
- **Starts what is stopped**, when the machine's "Start when needed" is on.
- **Works as the user you name**, with all of that user's groups.
- **Lets only owners choose an instance.** Editors see the address; agents work in the instance and never see it.
- **Has a managed mode** for instances someone else runs: a file only root can write limits Pi to one project and one
  ordinary user, and Pi never starts, stops or changes an instance. See [the spec](docs/specs/managed-mode.md).

## Requirements

- Pi Roam 1.10 or later on Linux, with the `incus` client on the `PATH` of its server.
- The server's user must reach Incus. That access is as good as root on the Incus host, for Pi and for any agent with
  tools on that computer.
- Linux instances on x64 or arm64.

## Install

On the computer that runs Pi:

```sh
pi-roam plugin install git:github.com/frostyard/roam-incus
```

Then add a machine of the kind "Incus instance" in Pi. `pi-roam plugin update` fetches a newer version.

## Remove

```sh
pi-roam plugin remove git:github.com/frostyard/roam-incus
```

The instances stay as they are.

## How it works

Pi's own daemon runs in the instance and `incus exec` carries its bytes, as `ssh` does for Pi Roam's SSH hosts. The
[overview](docs/design/overview.md) has the steps and the files.

## Limits

- It uses existing instances. It doesn't create or delete any.
- There is no port forwarding.
- A machine shows "Unavailable" only after a connection failed: Pi doesn't follow Incus's events.
- In managed mode, `incus rebuild` and a re-imported backup keep an instance's identity, so
  [Pi can't see them](docs/specs/managed-mode.md#what-the-pin-cant-see).

## Develop

```sh
mise install   # Node, pinned
make setup     # the locked packages
make ci        # what CI runs; needs no Incus
```

[docs/testing.md](docs/testing.md) has the tests against a real instance.

## Where to go next

- [AGENTS.md](AGENTS.md): the rules for agents and contributors.
- [docs/README.md](docs/README.md): the design, the spec and the tests.
- [SECURITY.md](SECURITY.md): report a vulnerability privately.
- [LICENSE](LICENSE): MIT.

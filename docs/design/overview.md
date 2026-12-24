# Overview

Living document. Contract: [specs/managed-mode.md](../specs/managed-mode.md).

The plugin adds one machine kind to Pi Roam, `bjk.incus.instance`. It was drafted on Pi Roam's built-in SSH plugin
(`apps/roam/plugins/ssh` in [earendil-works/pi](https://github.com/earendil-works/pi)) and follows its structure.

It has two modes. **Personal mode** is the default: owners pick any instance the server's `incus` reaches, and Pi may
start it. **Managed mode** is for instances someone else manages; the spec has all of it.

## How it works

Pi's daemon (`pi-env`) runs in the instance, and `incus exec` carries its bytes, as `ssh` does for SSH hosts. At each
start of a connection in personal mode (`incus-connection.ts`):

1. **Ready** (`untilReady`): ask Incus for the instance; start it when it is stopped and "Start when needed" is on; wait
   until commands run in it.
2. **Account**: look up the chosen user's ids and home inside (root without one).
3. **Daemon**: upload `pi-env` through `incus exec`'s stdin unless this very build is there, checked by SHA-256.
4. **Run**: hand pi-env the command `incus exec <remote>:<instance> … -- <daemon>`. For a user other than root it enters
   as root and becomes the user inside, with `setpriv` or else `su`: `incus exec --user` would leave out the user's
   other groups, such as `docker`.

The server and each session's worker do this for themselves; a worker first asks the server where the instance is, and
only a session's agent with Work on the machine gets an answer.

Containers and virtual machines differ in one place, `untilReady`: a container takes commands once it runs, a virtual
machine once the `incus-agent` inside it answers (Incus reports `processes: -1` until then).

## Who may

Only owners choose an instance. The server's `incus` reaches every instance of its remotes, and access to Incus is as
good as root on its host. Editors see the address and turn "Start when needed" (in managed mode nobody does); agents
work in it, never see it.

## Names

The plugin's name is `bjk.incus`, not the repository's. Pi stores machines under it and the policy file is
`/etc/pi/bjk.incus.json`, so a new name would lose both.

## Files

| File | What it is | Its counterpart in Pi Roam's SSH plugin |
| --- | --- | --- |
| `contract.ts` | the kind `bjk.incus.instance` | `contract.ts` |
| `incus.ts` | the `incus` client: run it, read an instance, ready it | new |
| `incus-connection.ts` | the pi-env connection | `ssh-connection.ts` and pi-env's `ssh.ts` |
| `connector.ts` | the server's way in (`MachineHosts`) | `connector.ts` |
| `targets.ts`, `connections.ts`, `worker.ts` | the workers' way in (`MachineEnvs`) | `targets.ts`, `host-connections.ts`, `worker.ts` |
| `policy.ts` | the device policy's file and the mode it makes | new |
| `managed.ts` | which instance stands under a name, against its enrollment | new |
| `store.ts`, `instance.ts` | stored data; the kind on the server | `store.ts`, `ssh-host.ts` |
| `instances.ts` | what the owners' picker offers | `config-hosts.ts` |
| `web.tsx` | make form and Settings | `ssh-host-make.tsx`, `ssh-host-settings.tsx` |

Nothing replaces SSH's keys, passwords, agent, host-key trust and staged secrets: the `incus` client brings the server
user's own access.

# Incus instances

A sketch of a Pi Roam plugin, modelled on `apps/roam/plugins/ssh`: an Incus container or virtual machine is a machine,
so agents' tools, terminals and Files run inside it.

It has two modes. **Personal mode** is the default: owners pick any instance the server's `incus` reaches, and Pi may
start it. **Managed mode** is for an installation whose instances someone else manages: a file only root can write
limits Pi to one project and one user who is not root, and Pi never starts anything. See "Managed mode".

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

## Managed mode

Root writes `/etc/pi/bjk.incus.json` on the server's machine (Linux; Roam's device policy, target §28):

```json
{ "managed": { "remote": "local", "project": "workstations", "user": "agent" } }
```

It counts as it is saved, without a restart, and `pi-roam config check` shows whether it is applied. All three names are
required and no other key is allowed.

| The file | What Pi does |
| --- | --- |
| absent | personal mode |
| good | managed mode |
| unreadable, no JSON, a missing or unknown key, `root` as the user, a bad drop-in in `bjk.incus.d` | no Incus machine works |
| only in the Pi's own config folder | no Incus machine works: the server's user can write there, so it enforces nothing |

**Enrollment.** An owner adds the machine. Pi asks Incus, not the guest, for the instance's type, `volatile.uuid` and
`volatile.uuid.generation`, and stores them. Nobody changes the machine after that, owners included. Deleting it only
forgets it in Pi.

**Each use.** The agent's every command asks the server, and the server asks Incus whether the enrolled instance is
still the one under that name. Another UUID, generation or type ends both connections, and an owner must add a new
machine. The generation also changes when a snapshot is restored. If Incus doesn't answer, that use fails and the next
one asks again.

**Machines from before.** One added in personal mode is refused until an owner adds it anew; its data stays as it was.
One enrolled in managed mode stays refused if the file goes away.

**Inside.** No command of Pi's runs as root in the instance. The user is looked up as `nobody`; a user that is missing,
has UID or GID 0, or has an unusable home is refused. The daemon runs through `incus exec --user --group`: right before
it starts, its own process checks that all its UIDs and GIDs are that user's and that it has no other group. So `docker`
and the like are missing here, unlike in personal mode.

### What Pi asks of Incus

Every call in managed mode, for `local`, `lab` and an instance `dev`. The tests compare these lists exactly.

| Who | When | Call |
| --- | --- | --- |
| Server | an owner opens the picker | `query local:/1.0/instances?recursion=1&project=lab` |
| Server | enrollment | `query local:/1.0/instances/dev?recursion=1&project=lab` |
| Server | each use by an agent | the same `query` |
| Server and worker | a connection starts, and again right before the daemon | the same `query` |
| Server and worker | a connection starts | `exec` as 65534:65534: read the user's passwd line |
| Server and worker | a connection starts | `exec` as the user: `uname -m`, check the daemon's SHA-256, upload it if missing |
| Server and worker | a connection starts | `exec` as the user: the daemon |

Both processes run as the server's user and both need these two rights: read instances in the project, and run commands
in the instance.

### What it chooses not to do, and what it can't

| Pi won't, because the plugin has no such call | What stops the server's user itself |
| --- | --- |
| start, stop, restart, create or delete an instance | nothing in this plugin: the user's access to Incus decides |
| ask about another remote or project | the same |
| run anything as root in the instance | the same: whoever may `exec` may do it as root |
| use another instance under the enrolled name | the same |
| widen the policy | file permissions: `/etc/pi` is root's |

So managed mode limits the plugin, not the account it runs as. An agent with tools on This device runs as that same user
and could call `incus` itself. Only Incus or the operating system can stop that, and this plugin doesn't try to.

An owner could also remove or replace the plugin. The device policy can prevent it in `/etc/pi/pi.json`: list
`bjk.incus` under `plugins.required` with an admin source, and set `plugins.ownFolder` to `false`. Once every machine is
enrolled, `"kinds": { "bjk.incus.instance": { "make": "none" } }` stops further ones.

### What the pin can't see

Two ways of replacing an instance keep its UUID and its generation, and Incus reports nothing else that lasts either
(checked on Incus 7.7):

- `incus rebuild`, which puts a new system under the same instance (checked on a container and a virtual machine)
- `incus import` of its backup after the instance was deleted (checked on a container)

Pi goes on using such an instance. Whoever manages it can make Pi refuse it by giving it a new generation right after,
before it starts:

```bash
incus config set local:dev --project lab volatile.uuid.generation="$(cat /proc/sys/kernel/random/uuid)"
```

Deleting the instance and creating a new one needs nothing: that one has another UUID.

### The gap between check and use

The checks are no lease. Pi asks Incus by name, then runs a command by name, and Incus has no call that runs one only in
a given UUID. An instance swapped in between would get those commands:

- before the daemon: the lookup as `nobody`, the upload and the daemon's start as the user, never root. A second check
  right before the daemon keeps the last gap to one client start.
- while connected: none. The connection ends with the instance it runs in, and the next start checks again.

An idle worker connection isn't closed when the policy or the agent's Work changes, but nothing uses it: its next use
asks the server first, is refused and closes it. A command already running may go on.

A remote is a name in the `incus` client's own configuration, which the server's user can point elsewhere.

### What a failure shows

Settings show this plugin's own sentence and no details; a user whose home folder is missing, for one, reads only
"Couldn't connect to the instance." One case shows more to an agent or in the server's log: when
the last `exec` fails, pi-env adds the last lines the `incus` client or the guest wrote. They hold no instance
configuration.

## Files

| File | What it is | In `plugins/ssh` |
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

## Who may

Only owners choose an instance. The server's `incus` reaches every instance of its remotes, and access to Incus is as
good as root on its host. Editors see the address and turn "Start when needed" (in managed mode nobody does); agents
work in it, never see it.

## Limits

- Linux guests on x64 and arm64 only. Windows guests are refused with a message.
- It uses existing instances. It doesn't create, stop or delete any; in managed mode it doesn't start any either.
- A user added to a group has it once the connection starts again, as with a sign-in.
- No port forwarding (`ForwardCarriers`); SSH hosts have none either.
- A machine shows Unavailable only after a connection failed; Pi doesn't follow Incus's events.

## Tests

- `npm test` runs the connector against Roam's own contract cases, once as each type, over a stand-in `incus`
  (`test/fake-incus`) and the real `pi-env` daemon, and the kind on a test server. Managed mode has four files
  (`test/managed*.test.ts`, `test/policy.test.ts`) over a stand-in that knows only `query` and `exec` and really changes
  users, in a Linux user namespace (`test/fake-guest-incus`). Without user namespaces the cases that need a guest are
  skipped.
- Types, `pi-roam plugin check` and every stand-in and page test passed on the published Pi Roam 1.10.0 and 1.11.0, with
  Node 26.15.1 (2026-12-23). `testPlugin` in both versions refuses a Pi Roam installed inside the plugin's parent
  folder, so `test/server.test.ts` needs its packages elsewhere (a linked `node_modules`).
- `INCUS_TEST_INSTANCE=local:default/<name> npm test` also runs `test/real-instance.e2e.test.ts` against a real
  instance, in personal mode. The tests stop and restart it, add a user `dev` and leave files in it: use a throwaway
  one, Debian or alike. It passed on a Debian 13 container and a Debian 13 virtual machine (Incus 7.7, 2026-12-23):
  starting a stopped instance, root and a user, files, terminals that outlive their connection, a restart, and a
  session's worker. With managed mode added it passed again on both, on Pi Roam 1.10.0 and 1.11.0, the user's groups
  through `setpriv` and `su` included. BusyBox's `su` (Alpine) was not tried. Before that it also passed on a container
  of a remote Incus server.
- `INCUS_MANAGED_TEST_INSTANCE=local:default/<name> npm test` runs `test/real-managed.e2e.test.ts` against a real
  instance, in managed mode. It stops, starts and restores the instance and puts a copy under its name: use a throwaway
  one. It passed on a Debian 13 container and a Debian 13 virtual machine, on 1.10.0 and 1.11.0 (Incus 7.7, 2026-12-23):
  enrollment, the daemon's own ids and groups, a restart, an instance that stays stopped, a restored snapshot, another
  instance under the name, and Pi calling only `query` and `exec`, never as root. Not tried: a remote Incus server.
- `npm run test:page` runs the make form and Settings on page stand-ins (`test/web.test.tsx`). Both were also checked by
  hand in a browser, at desktop and phone width, over a stand-in `incus` (2026-12-23), on 1.11.0 and before managed mode
  was added: its form and Settings have page tests only.

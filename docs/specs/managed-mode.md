# Spec: managed mode

What Pi does with Incus when a root-owned file limits it: which instance it may use, as whom, and every call it makes.
Who reads it: whoever manages the instances, and whoever changes `policy.ts`, `managed.ts` or `incus-connection.ts`.
The exact calls are held by `test/managed.test.ts`.

## The policy file

Root writes `/etc/pi/bjk.incus.json` on the server's machine (Linux; it is Pi Roam's device policy):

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

## Enrollment and use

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

## What Pi asks of Incus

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

## What it chooses not to do, and what it can't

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

## What the pin can't see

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

## The gap between check and use

The checks are no lease. Pi asks Incus by name, then runs a command by name, and Incus has no call that runs one only in
a given UUID. An instance swapped in between would get those commands:

- before the daemon: the lookup as `nobody`, the upload and the daemon's start as the user, never root. A second check
  right before the daemon keeps the last gap to one client start.
- while connected: none. The connection ends with the instance it runs in, and the next start checks again.

Taking the machine or its Work away from an agent, or changing the policy, closes no worker connection by itself. The
next use asks the server first and is refused. A refusal by the policy or the pin then closes the connection; one for
lost Work leaves it open and unused until the session's worker ends. A command already running may go on in each case.

A remote is a name in the `incus` client's own configuration, which the server's user can point elsewhere.

## What a failure shows

Settings show this plugin's own sentence and no details; a user whose home folder is missing, for one, reads only
"Couldn't connect to the instance." One case shows more to an agent or in the server's log: when
the last `exec` fails, pi-env adds the last lines the `incus` client or the guest wrote. They hold no instance
configuration.

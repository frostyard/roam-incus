# Tests

`make ci` runs the types, Biome, `pi-roam plugin check`, the stand-in tests and the page tests. It needs no Incus.

`make test` runs the tests in a copy of the repository whose `node_modules` is a link: Pi Roam's test kit refuses a
Pi Roam installed inside the plugin's own folder, and `test/server.test.ts` uses it.

## Stand-in tests

- `test/connector.test.ts` runs the connector through Pi Roam's own contract cases, once as each instance type, over a
  stand-in `incus` (`test/fake-incus`) and the real `pi-env` daemon. `test/server.test.ts` has the kind on a test server.
- `test/managed*.test.ts` and `test/policy.test.ts` cover managed mode over a stand-in that knows only `query` and
  `exec` (`test/fake-guest-incus`). It really changes users, in a Linux user namespace. Where those are not allowed, the
  cases that need a guest are skipped, so look at the count of skipped tests. Ubuntu needs
  `kernel.apparmor_restrict_unprivileged_userns=0`; CI sets it.
- `test/web.test.tsx` has the make form and Settings on page stand-ins.

## Tests against a real instance

They are skipped unless you name an instance. **Use a throwaway one**, Debian or alike: they stop, restart and restore it,
add a user and leave files in it. Run them in the copy that `scripts/test.sh` describes, or link `node_modules` yourself.

```sh
INCUS_TEST_INSTANCE=local:default/<name> npm test           # personal mode
INCUS_MANAGED_TEST_INSTANCE=local:default/<name> npm test   # managed mode; also puts a copy under the name
```

Results so far, on Pi Roam 1.10.0 and 1.11.0 with Node 26.15.1 and Incus 7.7 (December 2026):

| What | Debian 13 container | Debian 13 VM |
| --- | --- | --- |
| Personal mode: start when needed, root and a user, the user's groups, files, terminals, a restart, a session's worker | passed | passed |
| Managed mode: enrollment, the daemon's ids and groups, a restart, a stopped instance, a restored snapshot, another instance under the name, only `query` and `exec` | passed | passed |

Not tested: BusyBox's `su` (Alpine) for a user's groups, managed mode on a remote Incus server, and managed mode's form
and Settings in a real browser.

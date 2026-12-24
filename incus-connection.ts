// An instance's pi-env connection, on the server and a worker alike: Pi's daemon in the instance, its bytes carried by
// `incus exec`. Containers and virtual machines take the same path; only `untilReady` tells them apart.
// Both facets import this file, so it takes pi-env's values from each (`IncusConnecting`) and imports only their types.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathParts } from "@earendil-works/pi-roam/v1";
import type { Connection, envPathsOn, PiEnvDaemons } from "@earendil-works/pi-roam/v1/worker";
import type { IncusInstanceId, InstanceAddress } from "./contract.ts";
import { IncusError, type IncusRun, incus, named, untilReady } from "./incus.ts";
import { checkReady, inOwnWords, said } from "./managed.ts";
import { messages } from "./messages.ts";
import type { IncusTarget, ManagedTarget, PersonalTarget, Place } from "./own.ts";

/** What the connection is made with: the facet's own pi-env values. */
export type IncusConnecting = {
	readonly Connection: typeof Connection;
	readonly envPathsOn: typeof envPathsOn;
	readonly piEnvDaemons: () => PiEnvDaemons;
};

/** A connection to an instance, and why its last start failed (pi-env keeps only the text). */
export type InstanceConnection = { readonly connection: Connection; readonly failure: () => IncusError | undefined };

/**
 * A new connection to `target`; it starts at its first request. Each start (after a drop too) checks the instance and
 * the daemon in it anew: in personal mode an instance built anew under its name works again, in managed mode it is
 * refused. `failed` hears of each start that failed.
 */
export function connectTo(
	target: IncusTarget,
	connecting: IncusConnecting,
	failed?: (error: unknown) => void,
): InstanceConnection {
	let failure: IncusError | undefined;
	const connection = new connecting.Connection({
		command: async (signal) => {
			failure = undefined;
			try {
				return await commandFor(target, connecting, signal);
			} catch (error) {
				if (error instanceof IncusError) failure = error;
				failed?.(error);
				throw error;
			}
		},
	});
	return { connection, failure: () => failure };
}

/** The command that runs the daemon at `target`, once all it needs is there. */
async function commandFor(target: IncusTarget, connecting: IncusConnecting, signal: AbortSignal): Promise<string[]> {
	switch (target.kind) {
		case "personal":
			return personalCommand(target, connecting, signal);
		case "managed":
			try {
				return await managedCommand(target, connecting, signal);
			} catch (error) {
				throw inOwnWords(error);
			}
	}
}

/** Personal mode: the instance started when it may be, the daemon as root or as the user with all their groups. */
async function personalCommand(
	{ address, autoStart }: PersonalTarget,
	connecting: IncusConnecting,
	signal: AbortSignal,
): Promise<string[]> {
	await untilReady(address, autoStart, signal);
	const account = await accountOf(address, signal);
	const daemon = await deployed(address, account, connecting, signal);
	return daemonCommand(address, account, daemon);
}

/** Managed mode: the enrolled instance and no other, already running; nothing in it runs as root. */
async function managedCommand(
	target: ManagedTarget,
	connecting: IncusConnecting,
	signal: AbortSignal,
): Promise<string[]> {
	await checkReady(target, signal);
	const account = await guestAccount(target, signal);
	const daemon = await deployed(target.place, account, connecting, signal);
	// Again, right before the daemon runs: a first upload can take a while.
	await checkReady(target, signal);
	const { uid, gid } = account;
	return ["incus", ...execArgs(target.place, account), "sh", "-c", AS_ITSELF, "sh", uid, gid, daemon];
}

/**
 * The file namespace of instance `machine`'s environments (`FileSystem.id`): the same on the server and workers. In
 * managed mode another incarnation is another file system.
 */
export function filesOf(machine: IncusInstanceId, target: IncusTarget): string {
	switch (target.kind) {
		case "personal":
			return `bjk.incus:${machine}`;
		case "managed":
			return `bjk.incus:${machine}:${target.pin.uuid}:${target.pin.generation}`;
	}
}

/** Who commands run as inside: ids, since `incus exec` takes no names, and the home it sets for root alone. */
type Account = { readonly name: string; readonly uid: string; readonly gid: string; readonly home: string };

const ROOT: Account = { name: "root", uid: "0", gid: "0", home: "/root" };

/** The account of `address`'s user, asked of the instance itself. */
async function accountOf(address: InstanceAddress, signal: AbortSignal): Promise<Account> {
	const { user } = address;
	if (user === undefined) return ROOT;
	const line = await inside(address, ROOT, ["sh", "-c", ACCOUNT, "sh", user], { signal });
	const [name = "", , uid = "", gid = "", , home = ""] = line.trim().split(":");
	// A trust boundary: the instance's own answer.
	if (name !== user || !/^\d+$/.test(uid) || !/^\d+$/.test(gid) || pathParts(home)?.rules.system !== "posix")
		throw new IncusError(messages.message("noUser"), `incus: no usable account ${user}: ${line.trim()}`);
	return { name, uid, gid, home };
}

/** The account the lookup in managed mode runs as: every system lets it read who its users are, and little more. */
const NOBODY: Account = { name: "nobody", uid: "65534", gid: "65534", home: "/" };

/** The account of `target`'s user, never root's: asked of the instance itself, as nobody. */
async function guestAccount({ place, user }: ManagedTarget, signal: AbortSignal): Promise<Account> {
	const line = (await inside(place, NOBODY, ["sh", "-c", ACCOUNT, "sh", user], { signal })).trim();
	const [name = "", , uid = "", gid = "", , home = ""] = line.split(":");
	// A trust boundary: the instance's own answer, one line about this very user.
	const usable = name === user && !line.includes("\n") && isPlainId(uid) && isPlainId(gid);
	if (!usable || pathParts(home)?.rules.system !== "posix") throw said("badAccount");
	return { name, uid, gid, home };
}

/** Whether `id` is a user's or group's number other than root's. The highest one means "leave it as it is": root. */
function isPlainId(id: string): boolean {
	return /^[1-9]\d{0,9}$/.test(id) && Number(id) < 0xffffffff;
}

/** `$1`'s passwd line, nothing without one; minimal images have no `getent`. */
const ACCOUNT = 'getent passwd "$1" 2>/dev/null || grep "^$1:" /etc/passwd || true';

/** The command that runs `daemon` in the instance as `account`; pi-env appends the daemon's own arguments. */
function daemonCommand(address: InstanceAddress, account: Account, daemon: string): string[] {
	const { name, uid, gid } = account;
	if (uid === ROOT.uid) return ["incus", ...execArgs(address, account), daemon];
	// `incus exec` sets no groups beyond `--group`, so agents would miss the user's others (docker's, say). Root inside
	// takes them on and becomes the user before the daemon starts.
	const entering = execArgs(address, { ...account, uid: ROOT.uid, gid: ROOT.gid });
	return ["incus", ...entering, "sh", "-c", AS_USER, "sh", name, uid, gid, daemon];
}

/**
 * Runs `$4…` as user `$1` (ids `$2` and `$3`) with all of the user's groups. `setpriv` becomes the command; BusyBox's
 * can't set groups, and there `su`, which every system has, stays as its parent.
 */
const AS_USER = `name=$1 uid=$2 gid=$3; shift 3
if setpriv --help 2>&1 | grep -q -e --init-groups; then
	exec setpriv --reuid "$uid" --regid "$gid" --init-groups -- "$@"
fi
exec su -s /bin/sh -c 'exec "$@"' -- "$name" sh "$@"`;

/**
 * Runs `$3…` once this very process is user `$1` of group `$2` in every sense (real, effective, saved, file system) and
 * of no other group. The daemon takes the process over, so what was checked is what runs.
 */
const AS_ITSELF = `uid=$1 gid=$2 seen=; shift 2
while read -r key a b c d rest; do
	case $key in
	Uid:) [ "$a $b $c $d" = "$uid $uid $uid $uid" ] && seen=u$seen ;;
	Gid:) [ "$a $b $c $d" = "$gid $gid $gid $gid" ] && seen=g$seen ;;
	Groups:) [ -z "$a" ] || [ "$a $b" = "$gid " ] && seen=s$seen ;;
	esac
done < "/proc/$$/status"
[ "$seen" = sgu ] || { echo "pi: the daemon would not run as user $uid alone" >&2; exit 126; }
exec "$@"`;

/** The arguments of `incus` that run a command in the instance as `account`: no terminal, so bytes pass unchanged. */
function execArgs(address: Place, { name, uid, gid, home }: Account): string[] {
	return [
		"exec",
		named(address),
		...["--project", address.project],
		"--force-noninteractive",
		...["--user", uid, "--group", gid],
		...["--cwd", home],
		...["--env", `HOME=${home}`, "--env", `USER=${name}`],
		"--",
	];
}

/** Runs `command` in the instance as `account`; its stdout. No shell reads the arguments, so none needs quoting. */
function inside(address: Place, account: Account, command: readonly string[], run: IncusRun): Promise<string> {
	return incus([...execArgs(address, account), ...command], run);
}

/** The daemon's path in the instance, put there first unless this very one is there (as pi-env does over SSH). */
async function deployed(
	address: Place,
	account: Account,
	{ envPathsOn, piEnvDaemons }: IncusConnecting,
	signal: AbortSignal,
): Promise<string> {
	const machine = (await inside(address, account, ["uname", "-m"], { signal })).trim();
	const arch = ARCHS.get(machine);
	const binary = arch === undefined ? undefined : piEnvDaemons().for({ platform: "linux", arch });
	if (binary === undefined)
		throw new IncusError(messages.message("noDaemon", machine), `incus: no pi-env daemon for linux ${machine}`);
	const bytes = await readFile(binary);
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	// Named by its content: another Pi's version never collides with this one.
	const file = `${envPathsOn("linux", {}, account.home).tools}/pi-env-${sha256.slice(0, 32)}`;
	const has = await inside(address, account, ["sh", "-c", CHECK, "sh", file, sha256], { signal });
	if (has.trim() !== "present")
		await inside(address, account, ["sh", "-c", UPLOAD, "sh", file, sha256], {
			signal,
			stdin: bytes,
			timeoutMs: 300_000,
		});
	return file;
}

/** `uname -m`'s names for the systems pi-env has daemons for. */
const ARCHS: ReadonlyMap<string, "x64" | "arm64"> = new Map([
	["x86_64", "x64"],
	["aarch64", "arm64"],
]);

/** Whether file `$1` has the SHA-256 `$2`. */
const CHECK = `if [ -f "$1" ] && [ "$(sha256sum < "$1" | cut -d' ' -f1)" = "$2" ]; then echo present; else echo missing; fi`;

/** Writes stdin to file `$1` once its SHA-256 is `$2`: whole or not at all, also while another connect does the same. */
const UPLOAD = `set -e
d=$(dirname "$1"); mkdir -p "$d"
t=$(mktemp "$d/.pi-env.XXXXXX")
trap 'rm -f "$t"' EXIT
cat > "$t"
[ "$(sha256sum < "$t" | cut -d' ' -f1)" = "$2" ] || { echo "the pi-env upload is corrupt" >&2; exit 1; }
chmod 700 "$t"
mv -f "$t" "$1"`;

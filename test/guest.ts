// A managed guest for tests: `fake-guest-incus` on the PATH over a folder of the case's own, the instance as Incus
// would answer it (a secret in its configuration), and every call made to it. Nothing here reaches a real Incus.

import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { InstanceType } from "../contract.ts";
import type { Pin, Place } from "../own.ts";

const FAKE = fileURLToPath(new URL("fake-guest-incus", import.meta.url));

/** Where the guest is, and who works in it. */
export const PLACE: Place = { remote: "local", project: "lab", instance: "dev" };
export const USER = "agent";
export const ALLOWED = { remote: PLACE.remote, project: PLACE.project, user: USER };

/** What an owner enrolled: the guest as `guest` first makes it. */
export const PIN: Pin = {
	type: "container",
	uuid: "0b0d6a5e-1111-4222-8333-444455556666",
	generation: "0b0d6a5e-1111-4222-8333-444455556666",
};

/** Another UUID. */
export const OTHER = "9c9c9c9c-1111-4222-8333-444455556666";

/** A value of the instance's configuration that nobody may be shown. */
export const SECRET = "SECRET-MARKER-5e1c";

/** The guest's user line. */
export const PASSWD = `${USER}:x:1234:1235:${SECRET}:/srv:/bin/sh`;

/** Why the guest can't run here, or `false`: it needs user namespaces with a range of ids (`/etc/subuid`). */
export const unable: string | false = (() => {
	try {
		execFileSync("unshare", ["--user", "--map-auto", "--map-root-user", "--mount", "true"], { stdio: "ignore" });
		return false;
	} catch {
		return "no user namespaces with a range of ids here";
	}
})();

/** The instance as a test sets it. */
export type Standing = {
	readonly type?: InstanceType;
	readonly status_code?: number;
	readonly processes?: number;
	readonly uuid?: string;
	readonly generation?: string;
	readonly os?: string;
};

/** The API's answer for an instance that stands as `standing`. */
export function answerOf({
	type = "container",
	status_code = 103,
	processes = 7,
	uuid = PIN.uuid,
	generation = PIN.generation,
	os,
}: Standing = {}): string {
	const ids = {
		...(uuid === "" ? {} : { "volatile.uuid": uuid }),
		...(generation === "" ? {} : { "volatile.uuid.generation": generation }),
	};
	return JSON.stringify({
		name: PLACE.instance,
		project: PLACE.project,
		type,
		status: status_code === 103 ? "Running" : "Stopped",
		status_code,
		config: { "environment.TOKEN": SECRET, "cloud-init.user-data": SECRET, ...ids },
		state: { processes, os_info: os === undefined ? null : { os } },
	});
}

/** A guest under a test. */
export type Guest = {
	/** Writes one of the stand-in's files (`fake-guest-incus`). */
	set(file: string, text: string): Promise<void>;
	/** Every call so far, its arguments. */
	calls(): Promise<string[][]>;
	/** Forgets the calls so far. */
	forget(): Promise<void>;
	close(): Promise<void>;
};

/** A guest whose user has the passwd line `passwd`, standing as `standing`. */
export async function guest(standing: Standing = {}, passwd = PASSWD): Promise<Guest> {
	const dir = await mkdtemp(join(tmpdir(), "bjk-incus-guest-"));
	const [bin, state] = [join(dir, "bin"), join(dir, "state")];
	for (const folder of [bin, state, join(state, "home")]) await mkdir(folder);
	await symlink(FAKE, join(bin, "incus"));
	const set = (file: string, text: string) => writeFile(join(state, file), text);
	await set("place", `${PLACE.remote}:${PLACE.instance} ${PLACE.project}\n`);
	await set("instance", answerOf(standing));
	await set("list", `[${answerOf(standing)}]`);
	await set("passwd", `root:x:0:0:root:/root:/bin/sh\nnobody:x:65534:65534::/:/bin/false\n${passwd}\n`);
	await set("calls", "");
	await chmod(join(state, "passwd"), 0o644);
	// The home is the user's own, by the ids the namespace gives it.
	if (unable === false) inNamespace("chown", "1234:1235", join(state, "home"));
	const before = process.env.PATH;
	Object.assign(process.env, { PATH: `${bin}${delimiter}${before}`, FAKE_STATE: state });
	return {
		set,
		calls: async () =>
			(await readFile(join(state, "calls"), "utf8"))
				.split("\x1e")
				.filter((call) => call !== "")
				.map((call) => call.split("\x1f").slice(0, -1)),
		forget: () => set("calls", ""),
		close: async () => {
			process.env.PATH = before;
			// What the guest's user wrote is theirs: removed as root of the same namespace.
			if (unable === false) inNamespace("rm", "-rf", join(state, "home"));
			await rm(dir, { recursive: true, force: true });
		},
	};
}

/** The verbs of `calls`, each once, sorted. */
export function verbsOf(calls: readonly (readonly string[])[]): string[] {
	return [...new Set(calls.map(([verb = ""]) => verb))].sort();
}

/** Runs `command` as root of a namespace with the guest's ids. */
function inNamespace(...command: string[]): void {
	execFileSync("unshare", ["--user", "--map-auto", "--map-root-user", ...command]);
}

// The Incus connector against every machine connector's contract (`machineConnectorCases`), as a container and as a
// virtual machine, over a stand-in `incus` (`fake-incus`) and pi-env's real daemon; and what each type does on the way:
// a stopped instance is started or refused, a virtual machine is waited for until its agent answers; and how a user's
// groups are taken on (what they then are: `real-instance.e2e.test.ts`).
// Needs a pi-env daemon for this machine (in a checkout: `npm --prefix packages/env run build:daemon`).

import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ids, machineConnectorCases } from "@earendil-works/pi-roam/v1/testing";
import { incusConnector } from "../connector.ts";
import { IncusInstance, type InstanceType } from "../contract.ts";
import { PERSONAL } from "../policy.ts";
import type { StoredInstance } from "../store.ts";
import { standInStore } from "./stand-in-store.ts";

const MACHINE = ids.thing("dev", IncusInstance);
const FAKE = fileURLToPath(new URL("fake-incus", import.meta.url));

/** The stand-in instance as a case starts it. */
type Instance = {
	readonly type: InstanceType;
	readonly running?: boolean;
	readonly autoStart?: boolean;
	readonly instance?: string;
	readonly os?: string;
	readonly user?: string;
	/** Commands of the instance the case plays, by name: shell scripts. */
	readonly commands?: Readonly<Record<string, string>>;
};

/** A connector over the stand-in instance; the problem it reported last, and the client's calls. */
async function under(
	t: TestContext,
	{ type, running = true, autoStart = false, instance = "dev", os, user, commands = {} }: Instance,
) {
	const dir = await mkdtemp(join(tmpdir(), "bjk-incus-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const [bin, home, state] = [join(dir, "bin"), join(dir, "home"), join(dir, "state")];
	for (const folder of [bin, home, state]) await mkdir(folder);
	await symlink(FAKE, join(bin, "incus"));
	for (const [name, script] of Object.entries(commands)) {
		await writeFile(join(bin, name), `#!/bin/sh\n${script}\n`);
		await chmod(join(bin, name), 0o755);
	}
	await writeFile(join(state, "type"), type);
	await writeFile(join(state, "status"), running ? "103" : "102");
	await writeFile(join(state, "asks"), "2");
	await writeFile(join(state, "os"), os === undefined ? "null" : JSON.stringify({ os }));
	const before = { ...process.env };
	Object.assign(process.env, { PATH: `${bin}${delimiter}${before.PATH}`, FAKE_HOME: home, FAKE_STATE: state });
	t.after(() => {
		process.env.PATH = before.PATH;
	});
	const address = { remote: "local", project: "lab", instance, ...(user === undefined ? {} : { user }) };
	const stored: StoredInstance = { address, autoStart };
	const { stores, problem } = standInStore(stored);
	return {
		connector: incusConnector(stores, () => PERSONAL),
		machine: MACHINE,
		problem,
		calls: async () => (await readFile(join(state, "calls"), "utf8")).trim().split("\n"),
	};
}

for (const type of ["container", "virtual-machine"] as const) machineConnectorCases(type, (t) => under(t, { type }));

describe("readying an instance", () => {
	it("starts a stopped one when it may, then connects", async (t) => {
		const { connector, machine, problem, calls } = await under(t, {
			type: "virtual-machine",
			running: false,
			autoStart: true,
		});
		(await connector.connect(machine, context)).close();
		assert.equal(problem(), undefined);
		assert.equal((await calls()).filter((call) => call.startsWith("start local:dev --project lab")).length, 1);
	});

	it("runs nothing in a virtual machine before its agent answers", async (t) => {
		const { connector, machine, calls } = await under(t, { type: "virtual-machine" });
		(await connector.connect(machine, context)).close();
		const first = (await calls()).findIndex((call) => call.startsWith("exec"));
		assert.equal(first, 3, "two asks without the agent, one with it");
	});

	it("uploads the daemon once: the next connect finds it", async (t) => {
		const { connector, machine, calls } = await under(t, { type: "container" });
		(await connector.connect(machine, context)).close();
		(await connector.connect(machine, context)).close();
		assert.equal(
			(await calls()).filter((call) => call.includes("exec local:dev") && call.includes("set -e")).length,
			1,
		);
	});

	const refused: readonly (readonly [string, Instance, string])[] = [
		["a stopped one Pi may not start", { type: "container", running: false }, "stopped"],
		["one that is gone", { type: "container", instance: "gone" }, "noInstance"],
		["a Windows guest", { type: "virtual-machine", os: "Windows 11 Pro" }, "windows"],
	];
	for (const [what, instance, key] of refused)
		it(`refuses ${what}, saying why`, async (t) => {
			const { connector, machine, problem } = await under(t, instance);
			await assert.rejects(connector.connect(machine, context));
			assert.equal(problem(), key);
		});
});

/** The instance's user `dev`; root's home, which the stand-in keeps in the case's folder. */
const GETENT = "echo dev:x:1234:1235::/root:/bin/sh";

/** A `setpriv` that can take groups on: it notes how it was called and runs the command. */
const SETPRIV = `[ "$1" = --help ] && { echo " --init-groups"; exit; }
echo "setpriv $*" >> "$FAKE_STATE/calls"
while [ "$1" != -- ]; do shift; done
shift; exec "$@"`;

/** A `su` that notes how it was called and runs the command as `-s <shell> -c <command> -- <user> <arguments>` says. */
const SU = `echo "su $*" >> "$FAKE_STATE/calls"
shell=$2 command=$4; shift 6; exec "$shell" -c "$command" "$@"`;

describe("a user's groups", () => {
	const ways: readonly (readonly [string, Readonly<Record<string, string>>, string])[] = [
		["setpriv", { setpriv: SETPRIV }, "setpriv --reuid 1234 --regid 1235 --init-groups -- /"],
		[
			"su where setpriv can't",
			{ setpriv: "echo BusyBox >&2; exit 1", su: SU },
			'su -s /bin/sh -c exec "$@" -- dev sh /',
		],
	];
	for (const [way, commands, call] of ways)
		it(`are taken on by ${way}, by root inside, before the daemon starts`, async (t) => {
			const { connector, machine, calls } = await under(t, {
				type: "container",
				user: "dev",
				commands: { getent: GETENT, ...commands },
			});
			const connection = await connector.connect(machine, context);
			t.after(() => connection.close());
			const ran = await connection.host.env.exec(["true"], { cwd: "/" }, context);
			assert.ok(ran.ok && ran.value.exitCode === 0);
			assert.equal((await calls()).filter((line) => line.startsWith(call)).length, 1);
		});
});

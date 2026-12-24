// Managed mode's connection: the exact calls it makes to Incus, what it refuses before it touches the guest, and who the
// daemon runs as, over a guest that really changes users (`fake-guest-incus`) and pi-env's real daemon.

import assert from "node:assert/strict";
import { describe, it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import { ids, machineConnectorCases } from "@earendil-works/pi-roam/v1/testing";
import { incusConnector } from "../connector.ts";
import { IncusInstance } from "../contract.ts";
import type { Pin } from "../own.ts";
import { type Mode, PERSONAL } from "../policy.ts";
import type { StoredInstance } from "../store.ts";
import {
	ALLOWED,
	answerOf,
	type Guest,
	guest,
	OTHER,
	PASSWD,
	PIN,
	PLACE,
	SECRET,
	type Standing,
	USER,
	unable,
	verbsOf,
} from "./guest.ts";
import { standInStore } from "./stand-in-store.ts";

const MACHINE = ids.thing("dev", IncusInstance);
const MANAGED: Mode = { kind: "managed", allowed: ALLOWED };
/** The machine as an older version stored it: Pi may start it. */
const STORED: StoredInstance = { address: { ...PLACE, user: USER }, autoStart: true };

/** How a case differs from an enrolled guest that runs. */
type Case = {
	readonly standing?: Standing;
	readonly passwd?: string;
	readonly mode?: Mode;
	readonly stored?: StoredInstance;
	readonly pin?: Pin | null;
};

/** A connector over a guest, and what it reported. */
async function under(t: TestContext, { standing, passwd, mode = MANAGED, stored = STORED, pin = PIN }: Case = {}) {
	const at = await guest(standing, passwd);
	t.after(() => at.close());
	const { stores, ...reported } = standInStore(stored, pin);
	return { ...reported, guest: at, connector: incusConnector(stores, () => mode), machine: MACHINE };
}

/** `command`'s output on `host`, which must succeed. */
async function output(host: MachineHost, script: string): Promise<string> {
	const text: string[] = [];
	const options = { cwd: "/srv", onOutput: (part: string) => void text.push(part) };
	const ran = await host.env.exec(["sh", "-c", script], options, context);
	assert.ok(ran.ok && ran.value.exitCode === 0, text.join(""));
	return text.join("");
}

/** A call as a case expects it: scripts and hashes, which the source says, as `…`. */
const shortened = (call: readonly string[]) =>
	call.map((word) => (word.includes("\n") || word.includes(" ") || /[0-9a-f]{32}/.test(word) ? "…" : word));

const QUERY = ["query", "local:/1.0/instances/dev?recursion=1&project=lab"];
/** `incus exec` in the guest as `uid` and `gid`. */
const exec = (uid: string, gid: string, cwd: string, name: string) => [
	...["exec", "local:dev", "--project", "lab", "--force-noninteractive", "--user", uid, "--group", gid],
	...["--cwd", cwd, "--env", `HOME=${cwd}`, "--env", `USER=${name}`, "--"],
];
const AS_NOBODY = exec("65534", "65534", "/", "nobody");
const AS_USER = exec("1234", "1235", "/srv", USER);

describe("managed mode", { skip: unable }, () => {
	machineConnectorCases("a managed guest", (t) => under(t));

	it("makes these calls and no other", async (t) => {
		const { connector, guest } = await under(t);
		(await connector.connect(MACHINE, context)).close();
		const first = [
			QUERY,
			[...AS_NOBODY, "sh", "-c", "…", "sh", USER],
			[...AS_USER, "uname", "-m"],
			[...AS_USER, "sh", "-c", "…", "sh", "…", "…"],
			[...AS_USER, "sh", "-c", "…", "sh", "…", "…"],
			QUERY,
		];
		const calls = (await guest.calls()).map(shortened);
		assert.deepEqual(calls.slice(0, -1), first, "a first connect: it uploads the daemon");
		const run = [...AS_USER, "sh", "-c", "…", "sh", "1234", "1235", "…"];
		assert.deepEqual(calls.at(-1)!.slice(0, run.length), run, "and the daemon last");
		await guest.forget();
		(await connector.connect(MACHINE, context)).close();
		const again = (await guest.calls()).map(shortened);
		assert.deepEqual(again.slice(0, -1), first.toSpliced(4, 1), "a later one: no upload");
	});

	it("runs the daemon as the user alone: every id, no other group, no capability", async (t) => {
		const { connector } = await under(t);
		const connection = await connector.connect(MACHINE, context);
		t.after(() => connection.close());
		// The command's parent is the daemon.
		const status = await output(connection.host, 'grep -E "^(Uid|Gid|Groups|CapPrm|CapEff):" /proc/$PPID/status');
		assert.deepEqual(
			status
				.trim()
				.split("\n")
				.map((line) => line.trim().split(/\s+/)),
			[
				["Uid:", "1234", "1234", "1234", "1234"],
				["Gid:", "1235", "1235", "1235", "1235"],
				["Groups:"],
				["CapPrm:", "0000000000000000"],
				["CapEff:", "0000000000000000"],
			],
		);
		assert.match(await output(connection.host, "tr '\\0' ' ' < /proc/$PPID/cmdline"), /pi-env-[0-9a-f]{32} serve/);
		assert.equal(connection.host.env.id, `bjk.incus:${MACHINE}:${PIN.uuid}:${PIN.generation}`);
	});

	for (const [what, ignores] of [
		["another group", "groups"],
		["root", "user"],
	] as const)
		it(`runs no daemon when the client gives it ${what}`, async (t) => {
			const { connector, guest, problem } = await under(t);
			await guest.set("ignores", ignores);
			await assert.rejects(connector.connect(MACHINE, context), /would not run as user 1234 alone/);
			assert.equal(problem(), "managedFailed");
		});

	it("connects again to the same guest, and ends for good when another stands there", async (t) => {
		const { connector, guest, refusals } = await under(t);
		const connection = await connector.connect(MACHINE, context);
		t.after(() => connection.close());
		const { host } = connection;
		/** Ends the daemon, as a guest that went down does. */
		const drop = () => host.env.exec(["sh", "-c", "kill -9 $PPID"], { cwd: "/srv" }, context);
		await drop();
		assert.equal(await output(host, "echo back"), "back\n");
		assert.deepEqual(refusals, []);
		await guest.set("instance", answerOf({ generation: OTHER }));
		await drop();
		await guest.forget();
		const ran = await host.env.exec(["true"], { cwd: "/srv" }, context);
		assert.equal(ran.ok, false);
		assert.deepEqual(refusals, ["replaced"]);
		assert.deepEqual(await guest.calls(), [QUERY], "nothing ran in the other one");
	});

	it("leaves a stopped guest stopped, also on a reconnect and when Pi once could start it", async (t) => {
		const { connector, guest, problem } = await under(t);
		const connection = await connector.connect(MACHINE, context);
		t.after(() => connection.close());
		await guest.set("instance", answerOf({ status_code: 102 }));
		await connection.host.env.exec(["sh", "-c", "kill -9 $PPID"], { cwd: "/srv" }, context);
		await guest.forget();
		assert.equal((await connection.host.env.exec(["true"], { cwd: "/srv" }, context)).ok, false);
		await assert.rejects(connector.connect(MACHINE, context), /isn't running/);
		assert.equal(problem(), "managedStopped");
		assert.deepEqual(await guest.calls(), [QUERY, QUERY], "asked, never started");
	});

	it("runs no daemon in a guest put in its place during the upload", async (t) => {
		const { connector, guest, problem } = await under(t);
		await guest.set("swap", answerOf({ uuid: OTHER, generation: OTHER }));
		await assert.rejects(connector.connect(MACHINE, context), /made anew/);
		assert.equal(problem(), "replaced");
		assert.deepEqual((await guest.calls()).at(-1), QUERY, "no daemon after the second look");
	});
});

describe("managed mode refuses, having only asked Incus", () => {
	const refused: readonly (readonly [string, Case, string])[] = [
		["another UUID under the name", { standing: { uuid: OTHER } }, "replaced"],
		["another generation under the name", { standing: { generation: OTHER } }, "replaced"],
		["another type under the name", { standing: { type: "virtual-machine" } }, "replaced"],
		["no UUID", { standing: { uuid: "" } }, "noIdentity"],
		["no generation", { standing: { generation: "" } }, "noIdentity"],
		["a UUID that is none", { standing: { uuid: "dev" } }, "noIdentity"],
		["a stopped guest", { standing: { status_code: 102 } }, "managedStopped"],
		["a frozen guest", { standing: { status_code: 110 } }, "managedStopped"],
		[
			"a virtual machine whose agent doesn't answer",
			{ standing: { type: "virtual-machine", processes: -1 }, pin: { ...PIN, type: "virtual-machine" } },
			"noAgent",
		],
		["a Windows guest", { standing: { os: "Windows 11 Pro" } }, "windows"],
	];
	for (const [what, given, key] of refused)
		it(what, async (t) => {
			const { connector, guest, problem, shown } = await under(t, given);
			await assert.rejects(connector.connect(MACHINE, context));
			assert.equal(problem(), key);
			assert.equal(shown()?.details, "");
			assert.deepEqual(await guest.calls(), [QUERY]);
		});
});

describe("managed mode refuses, having asked nothing", () => {
	const elsewhere = (address: object): StoredInstance => ({ ...STORED, address: { ...STORED.address, ...address } });
	const { user: _user, ...nobody } = STORED.address;
	const refused: readonly (readonly [string, Case, string])[] = [
		["a machine from before it", { pin: null }, "notEnrolled"],
		["another project", { stored: elsewhere({ project: "default" }) }, "outOfScope"],
		["another remote", { stored: elsewhere({ remote: "far" }) }, "outOfScope"],
		["another user", { stored: elsewhere({ user: "root" }) }, "outOfScope"],
		["no user", { stored: { ...STORED, address: nobody } }, "outOfScope"],
		["anything while the policy is broken", { mode: { kind: "blocked" } }, "policyBroken"],
		["an enrolled machine once the policy is gone", { mode: PERSONAL }, "policyGone"],
	];
	for (const [what, given, key] of refused)
		it(what, async (t) => {
			const { connector, guest, problem } = await under(t, given);
			await assert.rejects(connector.connect(MACHINE, context));
			assert.equal(problem(), key);
			assert.deepEqual(await guest.calls(), []);
		});
});

describe("managed mode refuses an account", { skip: unable }, () => {
	const [, , , , , home] = PASSWD.split(":");
	const refused: readonly (readonly [string, string])[] = [
		["the guest doesn't have", "other:x:1234:1235::/srv:/bin/sh"],
		["with root's UID", `${USER}:x:0:1235::${home}:/bin/sh`],
		["with root's UID in other words", `${USER}:x:00:1235::${home}:/bin/sh`],
		["with the UID that means none", `${USER}:x:4294967295:1235::${home}:/bin/sh`],
		["with no UID", `${USER}:x::1235::${home}:/bin/sh`],
		["with root's group", `${USER}:x:1234:0::${home}:/bin/sh`],
		["with no home", `${USER}:x:1234:1235:::/bin/sh`],
		["with a home that is no full path", `${USER}:x:1234:1235::srv:/bin/sh`],
	];
	for (const [what, passwd] of refused)
		it(what, async (t) => {
			const { connector, guest, problem, shown } = await under(t, { passwd });
			await assert.rejects(connector.connect(MACHINE, context), /no usable account/);
			assert.equal(problem(), "badAccount");
			assert.equal(shown()?.details, "");
			const calls = (await guest.calls()).map(shortened);
			assert.deepEqual(calls, [QUERY, [...AS_NOBODY, "sh", "-c", "…", "sh", USER]], "only the lookup, as nobody");
		});
});

describe("what a failure says", () => {
	const failures: readonly (readonly [string, (guest: Guest) => Promise<void>])[] = [
		["Incus's own words", (at) => at.set("fails", `Error: ${SECRET} at https://10.0.0.1:8443\n`)],
		["an answer that is no JSON", (at) => at.set("instance", `{"config":{"environment.TOKEN":"${SECRET}"`)],
		["an answer of another shape", (at) => at.set("instance", JSON.stringify({ config: { TOKEN: SECRET } }))],
	];
	for (const [what, fail] of failures)
		it(`never shows ${what}`, async (t) => {
			const { connector, guest, shown } = await under(t);
			await fail(guest);
			const error = await connector.connect(MACHINE, context).then(
				() => assert.fail("connected"),
				(error: unknown) => String(error),
			);
			for (const text of [error, JSON.stringify(shown())]) assert.doesNotMatch(text, /SECRET|10\.0\.0\.1/);
			assert.equal(shown()?.message.key, "managedFailed");
			assert.deepEqual(verbsOf(await guest.calls()), ["query"]);
		});
});

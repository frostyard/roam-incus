// Commands through Roam's real worker and server after a personal machine's settings change, over two stand-in guests.

import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { IncusInstance, type InstanceAddress } from "../contract.ts";
import type { Guest } from "./guest.ts";
import { eventually, POLICY, pi } from "./pi.ts";
import { printed, working } from "./working.ts";

const PLACE = { remote: "local", project: "lab", instance: "dev" };
const ADDRESS = { ...PLACE, user: "alice" };
const FAKE = fileURLToPath(new URL("fake-personal-incus", import.meta.url));
const WHERE = 'printf "%s:%s" "$INCUS_TEST_INSTANCE" "$INCUS_TEST_LOGIN"';

/** Two guests with markers for place and user, without changing the test runner's real credentials. */
async function personal(t: TestContext, address: InstanceAddress) {
	const dir = await mkdtemp(join(tmpdir(), "bjk-incus-personal-"));
	const bin = join(dir, "bin");
	const path = process.env.PATH;
	const state = process.env.INCUS_TEST_STATE;
	const close = async () => {
		if (path === undefined) delete process.env.PATH;
		else process.env.PATH = path;
		if (state === undefined) delete process.env.INCUS_TEST_STATE;
		else process.env.INCUS_TEST_STATE = state;
		await rm(dir, { recursive: true, force: true });
	};
	try {
		for (const folder of [bin, join(dir, "dev"), join(dir, "other")]) await mkdir(folder);
		for (const name of ["incus", "getent", "setpriv", "su"]) await symlink(FAKE, join(bin, name));
		const set = (file: string, text: string) => writeFile(join(dir, file), text);
		await set("calls", "");
		Object.assign(process.env, { PATH: `${bin}${delimiter}${path}`, INCUS_TEST_STATE: dir });
		const guest: Guest = {
			set,
			calls: async () =>
				(await readFile(join(dir, "calls"), "utf8"))
					.split("\x1e")
					.filter(Boolean)
					.map((call) => call.split("\x1f").slice(0, -1)),
			forget: () => set("calls", ""),
			close,
		};
		return await working(t, await pi(t, undefined, guest), { address, autoStart: false });
	} finally {
		// Leave the stand-in on PATH until the test server and worker have closed.
		t.after(close);
	}
}

const edits = [
	{ field: "instance", address: { ...ADDRESS, instance: "other" }, next: "other:alice" },
	{ field: "user", address: { ...ADDRESS, user: "bob" }, next: "dev:bob" },
];

for (const { field, address, next } of edits) {
	it(`uses the new ${field} for the next worker and server commands`, async (t) => {
		const at = await personal(t, ADDRESS);
		const worker = async () => printed(await at.agentEnv(), WHERE);
		const server = async () => printed((await at.serverHost()).env, WHERE);
		assert.equal(await worker(), "dev:alice", "original worker connection");
		assert.equal(await server(), "dev:alice", "original server connection");
		await at.server.host.root(
			async (ctx) => {
				const ref = await ctx.get(IncusInstance.contract, { workspace: at.workspace, thing: at.machine });
				await ref.setAddress!({ address }, ctx);
			},
			context,
			{ principal: at.owner },
		);
		assert.equal(await worker(), next, "next worker command");
		assert.equal(await server(), next, "next server command");
	});
}

it("refuses a missing named user without deploying or running the daemon as root", async (t) => {
	const user = "missing-fixture-user";
	const at = await personal(t, { ...PLACE, user });
	await assert.rejects(at.serverHost());
	assert.equal(await at.problem(), "noUser");
	const execs = (await at.guest.calls()).filter(([verb]) => verb === "exec");
	assert.equal(execs.length, 1, "only the account lookup ran in the guest");
	assert.equal(execs[0]?.at(-1), user);
});

it("refuses an existing personal machine when device policy takes effect, ending both root connections", async (t) => {
	const at = await personal(t, PLACE);
	const worker = await at.agentEnv();
	const server = (await at.serverHost()).env;
	assert.equal(await printed(worker, WHERE), "dev:root");
	assert.equal(await printed(server, WHERE), "dev:root");
	await at.guest.forget();
	await at.policy(POLICY, "managed");
	await assert.rejects(at.agentEnv(), /an owner must add it as a new machine/);
	assert.equal(await printed(worker, WHERE), undefined, "the worker's old connection cannot run commands");
	await eventually("the server's old connection closed", async () => (await printed(server, WHERE)) === undefined);
	await assert.rejects(at.serverHost(), /an owner must add it as a new machine/);
	assert.deepEqual(await at.guest.calls(), [], "no new Incus calls for the refused machine");
});

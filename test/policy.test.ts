// The device policy's file, read by Roam's own config reader: what each file makes of the plugin, live.

import assert from "node:assert/strict";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { ALLOWED } from "./guest.ts";
import { FILE, POLICY, pi } from "./pi.ts";

/** A policy whose `managed` differs by `change`. */
const changed = (change: object) => JSON.stringify({ managed: { ...ALLOWED, ...change } });

it("follows the file: none is personal mode, a good one managed mode, a bad one blocks, each as it is saved", async (t) => {
	const at = await pi(t, undefined);
	assert.deepEqual(at.mode(), { kind: "personal" });
	await at.policy(POLICY, "managed");
	assert.deepEqual(at.mode(), { kind: "managed", allowed: ALLOWED });
	// The reader keeps a file's last good value while its bytes are bad: that one doesn't count.
	await at.policy("{ not json", "blocked");
	await at.policy(POLICY, "managed");
	await at.policy(undefined, "personal");
});

it("blocks for every file that isn't a whole, good policy", async (t) => {
	const at = await pi(t, POLICY);
	const { user: _user, ...nobody } = ALLOWED;
	const bad: Readonly<Record<string, string>> = {
		"an empty file": "",
		"no policy in it": "{}",
		"a policy that is none": '{"managed":false}',
		"no user": JSON.stringify({ managed: nobody }),
		"a blank user": changed({ user: "" }),
		"root as the user": changed({ user: "root" }),
		"a user that is a number": changed({ user: "0" }),
		"a blank project": changed({ project: "" }),
		"every project": changed({ project: "--all-projects" }),
		"two remotes in one": changed({ remote: "a:b" }),
		"a misspelt key": changed({ autostart: true }),
		"another key beside it": JSON.stringify({ managed: ALLOWED, personal: true }),
	};
	for (const [what, text] of Object.entries(bad)) {
		await at.policy(text, "blocked");
		assert.equal(at.mode().kind, "blocked", what);
		await at.policy(POLICY, "managed");
	}
});

it("blocks for a file it can't read or trust, and for a bad drop-in beside a good file", async (t) => {
	const at = await pi(t, POLICY);
	const file = join(at.admin, FILE);
	await rm(file);
	await symlink(join(at.admin, "gone.json"), file);
	await at.turns("blocked");
	await rm(file);
	await at.policy(POLICY, "managed");
	const more = join(at.admin, "bjk.incus.d");
	await mkdir(more);
	await writeFile(join(more, "10-more.json"), changed({ user: "root" }));
	await at.turns("blocked");
	await rm(more, { recursive: true });
	await at.turns("managed");
});

it("takes no policy from the Pi's own folder: alone it blocks, beside the device policy's it changes nothing", async (t) => {
	const at = await pi(t, undefined);
	const own = join(at.server.dataDir, FILE);
	await writeFile(own, changed({ project: "wider" }), { mode: 0o600 });
	await at.turns("blocked");
	await at.policy(POLICY, "managed");
	assert.deepEqual(at.mode(), { kind: "managed", allowed: ALLOWED });
});

it("tells `pi-roam config check` how the file stands", async (t) => {
	const at = await pi(t, POLICY);
	const runtime = await at.server.host.registry(ServerRuntime, context);
	const entries = async () => {
		const { files, checked } = await runtime.value.config.check(context);
		assert.equal(checked, true, "every reporter answered");
		return JSON.stringify(files.find(({ name }) => name === FILE));
	};
	assert.match(await entries(), /"status":"applied"/);
	await at.policy(changed({ user: "root" }), "blocked");
	assert.match(await entries(), /"status":"not-applied".*no Incus machine works/);
});

// Managed mode against a real instance: what the stand-in guest can't show. It runs only when told which instance it may
// use, a throwaway one (Debian or alike): it stops, starts and restores it, and makes another one under its name.
//   INCUS_MANAGED_TEST_INSTANCE=local:default/<name> npm test
// Whoever manages the instance is this file (`client`); Pi's own calls go through a recorder, which only `query` and
// `exec` may reach. The cases share the instance and run in order.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { InstanceInput } from "../contract.ts";
import type { Pin } from "../own.ts";
import { IncusStore } from "../store.ts";
import { type Guest, USER, verbsOf } from "./guest.ts";
import { eventually, pi } from "./pi.ts";
import { printed, working } from "./working.ts";

const NAMED = /^([^:]+):([^/]+)\/(.+)$/.exec(process.env.INCUS_MANAGED_TEST_INSTANCE ?? "");

if (NAMED === null) it.skip("INCUS_MANAGED_TEST_INSTANCE names no instance");
else {
	const [, remote = "", project = "", instance = ""] = NAMED;
	const REAL = execFileSync("sh", ["-c", "command -v incus"], { encoding: "utf8" }).trim();
	const POLICY = JSON.stringify({ managed: { remote, project, user: USER } });
	const INPUT: InstanceInput = { address: { remote, project, instance, user: USER }, autoStart: false };

	/** Runs `incus <args>` as whoever manages the instance: not recorded. */
	const client = (...args: string[]): string =>
		execFileSync(REAL, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const incus = (...args: string[]): string => client(...args, "--project", project);
	const named = `${remote}:${instance}`;
	const inside = (script: string) => client("exec", named, "--project", project, "-T", "--", "sh", "-c", script);
	/** What Incus says of the instance, read past the plugin. */
	const now = (): { status: string; type: Pin["type"]; config: Record<string, string> } =>
		JSON.parse(client("query", `${remote}:/1.0/instances/${instance}?project=${project}`));
	const status = () => now().status;
	const identity = (): Pin => {
		const { type, config } = now();
		return { type, uuid: config["volatile.uuid"]!, generation: config["volatile.uuid.generation"]! };
	};

	/** Starts the instance unless it runs; resolves once commands run in it. */
	const up = async () => {
		if (status() !== "Running") incus("start", named);
		for (const deadline = Date.now() + 90_000; ; ) {
			try {
				inside("true");
				return;
			} catch (error) {
				if (Date.now() > deadline) throw error;
				await new Promise((resolve) => setTimeout(resolve, 500));
			}
		}
	};
	const down = () => {
		if (status() !== "Stopped") incus("stop", named, "--force");
	};

	let recorder: Guest;

	before(async () => {
		await up();
		// An account with another group, and nothing of an earlier run's.
		inside(`id ${USER} 2>/dev/null || useradd -u 1234 -s /bin/bash -G audio ${USER}; rm -rf /home/${USER}`);
		// Written out before the forced stop, which would lose it in a virtual machine.
		inside(`mkdir /home/${USER} && chown ${USER}: /home/${USER} && sync`);
		down();
		recorder = await recorded(REAL);
	});
	after(() => recorder?.close());

	/** A Pi in managed mode with a session at work in the instance, enrolled as it stands now. */
	const enrolled = async (t: TestContext) => working(t, await pi(t, POLICY, recorder), INPUT);

	describe(`${instance}, managed`, () => {
		it("is enrolled while stopped, as Incus has it, and stays stopped", async (t) => {
			const at = await enrolled(t);
			assert.deepEqual(at.mode(), { kind: "managed", allowed: { remote, project, user: USER } });
			const store = await at.server.host.get(IncusStore, {}, context);
			assert.deepEqual((await store.enrollments.get(at.machine, context))?.pin, identity());
			assert.equal(await printed(await at.agentEnv(), "echo up"), undefined);
			await assert.rejects(at.serverHost(), /isn't running/);
			assert.equal(await at.problem(), "managedStopped");
			assert.equal(status(), "Stopped");
			assert.deepEqual(verbsOf(await recorder.calls()), ["query"]);
		});

		it("runs the daemon as the user alone, for the agent and the server", async (t) => {
			await up();
			await recorder.forget();
			const at = await enrolled(t);
			const envs = [await at.agentEnv(), (await at.serverHost()).env];
			for (const env of envs) {
				// The command's parent is the daemon. Its list of groups is empty, or holds its own alone.
				const daemon = await printed(env, 'grep -E "^(Uid|Gid|CapPrm|CapEff):" /proc/$PPID/status | tr "\\t" " "');
				assert.deepEqual(daemon?.split("\n"), [
					"Uid: 1234 1234 1234 1234",
					"Gid: 1234 1234 1234 1234",
					"CapPrm: 0000000000000000",
					"CapEff: 0000000000000000",
				]);
				const groups = await printed(env, 'grep "^Groups:" /proc/$PPID/status');
				assert.match(groups ?? "", /^Groups:\s*(1234)?$/);
				t.diagnostic(`the daemon's ${JSON.stringify(groups)}`);
				assert.equal(await printed(env, "id -Gn; echo $HOME $USER"), `${USER}\n/home/${USER} ${USER}`);
				assert.equal(await printed(env, "cat /etc/shadow 2>/dev/null || echo refused"), "refused");
			}
			const calls = await recorder.calls();
			assert.deepEqual(verbsOf(calls), ["exec", "query"]);
			const ran = calls.filter(([verb]) => verb === "exec").map((call) => call.slice(1, call.indexOf("--")));
			const who = ran.map((flags) => `${flags[flags.indexOf("--user") + 1]}:${flags[flags.indexOf("--group") + 1]}`);
			assert.deepEqual([...new Set(who)].sort(), ["1234:1234", "65534:65534"], "nothing entered as root");
		});

		it("comes back by itself after whoever manages it restarted it", async (t) => {
			await up();
			const at = await enrolled(t);
			const envs = [await at.agentEnv(), (await at.serverHost()).env];
			for (const env of envs) assert.equal(await printed(env, "echo here"), "here");
			incus("restart", named, "--force");
			const since = Date.now();
			for (const env of envs)
				await eventually("the connection back", async () => (await printed(env, "echo back")) === "back", 60_000);
			t.diagnostic(`back in ${Date.now() - since} ms`);
		});

		it("is left stopped under both connections, however often they are used", async (t) => {
			await up();
			const at = await enrolled(t);
			const envs = [await at.agentEnv(), (await at.serverHost()).env];
			for (const env of envs) assert.equal(await printed(env, "echo here"), "here");
			down();
			await recorder.forget();
			for (let use = 0; use < 3; use++)
				for (const env of envs) assert.equal(await printed(env, "echo up"), undefined);
			assert.equal(status(), "Stopped");
			assert.deepEqual(verbsOf(await recorder.calls()), ["query"]);
		});

		it("is refused once put back to a snapshot, until an owner enrolls it anew", async (t) => {
			await up();
			const at = await enrolled(t);
			assert.equal(await printed(await at.agentEnv(), "echo here"), "here");
			const was = identity();
			down();
			incus("snapshot", "create", named, "back");
			incus("snapshot", "restore", named, "back");
			incus("snapshot", "delete", named, "back");
			assert.equal(identity().uuid, was.uuid);
			assert.notEqual(identity().generation, was.generation);
			await up();
			await recorder.forget();
			await assert.rejects(at.agentEnv(), /made anew/);
			await assert.rejects(at.serverHost(), /made anew/);
			assert.deepEqual(verbsOf(await recorder.calls()), ["query"]);
			const anew = await enrolled(t);
			assert.equal(await printed(await anew.agentEnv(), "echo anew"), "anew");
		});

		it("is refused when another instance stands under its name", async (t) => {
			await up();
			const at = await enrolled(t);
			const [agent, server] = [await at.agentEnv(), (await at.serverHost()).env];
			for (const env of [agent, server]) assert.equal(await printed(env, "echo here"), "here");
			// The same content, the user included: only Incus can tell them apart.
			down();
			incus("copy", named, `${named}-copy`);
			incus("delete", named);
			incus("rename", `${named}-copy`, instance);
			await up();
			await recorder.forget();
			await assert.rejects(at.agentEnv(), /made anew/);
			for (const env of [agent, server]) assert.equal(await printed(env, "echo still"), undefined);
			await assert.rejects(at.serverHost(), /made anew/);
			assert.equal(await at.problem(), "replaced");
			assert.deepEqual(verbsOf(await recorder.calls()), ["query"], "nothing ran in the other one");
		});
	});
}

/** The real client at `real` as `incus` on the PATH, each call to it kept: a `Guest` that nothing can be told. */
async function recorded(real: string): Promise<Guest> {
	const dir = await mkdtemp(join(tmpdir(), "bjk-incus-recorder-"));
	const log = join(dir, "calls");
	await writeFile(log, "");
	// One write per call, so calls made at once stay apart.
	const script = `#!/bin/sh\nprintf '%s\\037' "$@" "$(printf '\\036')" >> '${log}'\nexec '${real}' "$@"\n`;
	await writeFile(join(dir, "incus"), script, { mode: 0o755 });
	const path = process.env.PATH;
	process.env.PATH = `${dir}${delimiter}${path}`;
	return {
		set: () => Promise.reject(new Error("a real instance: whoever manages it changes it")),
		calls: async () =>
			(await readFile(log, "utf8"))
				.split("\x1e\x1f")
				.filter((call) => call !== "")
				.map((call) => call.split("\x1f").slice(0, -1)),
		forget: () => writeFile(log, ""),
		close: async () => {
			process.env.PATH = path;
			await rm(dir, { recursive: true, force: true });
		},
	};
}

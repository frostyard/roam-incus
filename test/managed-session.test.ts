// Managed mode in use, both ways in at once: a session's agent through its worker's connection, the server through its
// own, in one guest that really changes users. Whatever happens, Incus is only ever asked (`query`) and run in (`exec`).

import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, isChordError, Workspace } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { IncusTargets } from "../own.ts";
import { IncusStore } from "../store.ts";
import { ALLOWED, answerOf, OTHER, PIN, PLACE, SECRET, USER, unable, verbsOf } from "./guest.ts";
import { eventually, POLICY, pi } from "./pi.ts";
import { hostOf, printed, working } from "./working.ts";

const QUERY = ["query", "local:/1.0/instances/dev?recursion=1&project=lab"];

it(
	"works for the agent and the server as the user, and ends for both when another guest stands there",
	{ skip: unable },
	async (t) => {
		const at = await working(t, await pi(t, POLICY));
		const agent = await at.agentEnv();
		const server = (await at.serverHost()).env;
		for (const env of [agent, server]) assert.equal(await printed(env, "id -u; id -g; id -G"), "1234\n1235\n1235");
		assert.equal(agent.id, server.id, "one file system");

		// The same guest: the next command asks Incus once, and the connection stays.
		await at.guest.forget();
		assert.equal(await printed(await at.agentEnv(), "echo again"), "again");
		assert.deepEqual(await at.guest.calls(), [QUERY]);

		// Its name now stands for another: the agent's next command finds out, and both connections end.
		await at.guest.set("instance", answerOf({ uuid: OTHER, generation: OTHER }));
		await at.guest.forget();
		await assert.rejects(at.agentEnv(), /made anew/);
		assert.equal(await printed(agent, "echo still"), undefined, "the worker's connection is closed");
		assert.equal(await printed(server, "echo still"), undefined, "the server's too");
		assert.equal(await at.problem(), "replaced");
		await assert.rejects(at.serverHost(), /made anew/);
		assert.deepEqual(verbsOf(await at.guest.calls()), ["query"], "nothing ran in the other guest");

		// No way back but the enrolled guest itself.
		await at.guest.set("instance", answerOf());
		assert.equal(await printed(await at.agentEnv(), "echo back"), "back");
		assert.equal(await printed((await at.serverHost()).env, "echo back"), "back");
	},
);

it("refuses only the uses while Incus doesn't answer, and keeps the connections", { skip: unable }, async (t) => {
	const at = await working(t, await pi(t, POLICY));
	const agent = await at.agentEnv();
	const server = (await at.serverHost()).env;
	for (const env of [agent, server]) assert.equal(await printed(env, "echo here"), "here");
	await at.guest.set("fails", `Error: ${SECRET}\n`);
	await assert.rejects(at.agentEnv(), (error) => !String(error).includes(SECRET));
	await at.guest.set("fails", "");
	await at.guest.forget();
	assert.equal(await printed(await at.agentEnv(), "echo again"), "again");
	assert.equal(await printed(server, "echo again"), "again");
	assert.deepEqual(await at.guest.calls(), [QUERY], "neither connected anew");
});

it("ends both connections when the server is the one to find another guest", { skip: unable }, async (t) => {
	const at = await working(t, await pi(t, POLICY));
	const agent = await at.agentEnv();
	const server = (await at.serverHost()).env;
	for (const env of [agent, server]) assert.equal(await printed(env, "echo here"), "here");
	await at.guest.set("instance", answerOf({ generation: OTHER }));
	await server.exec(["sh", "-c", "kill -9 $PPID"], { cwd: "/srv" }, context);
	assert.equal(await printed(server, "echo still"), undefined);
	await eventually("the reason noted", async () => (await at.problem()) === "replaced");
	await assert.rejects(at.agentEnv(), /made anew/);
	assert.equal(await printed(agent, "echo still"), undefined);
});

it(
	"starts nothing for a stopped guest, though its record says Pi may, on either way in",
	{ skip: unable },
	async (t) => {
		const at = await working(t, await pi(t, POLICY));
		const agent = await at.agentEnv();
		const server = (await at.serverHost()).env;
		for (const env of [agent, server]) assert.equal(await printed(env, "echo here"), "here");
		// As a record from an older version, or one written past the plugin's own checks.
		await at.server.host.root(
			async (ctx) => (await ctx.get(IncusStore, {})).setAutoStart({ thing: at.machine, on: true }, ctx),
			context,
		);
		await at.guest.set("instance", answerOf({ status_code: 102 }));
		for (const env of [agent, server]) await env.exec(["sh", "-c", "kill -9 $PPID"], { cwd: "/srv" }, context);
		await at.guest.forget();
		for (const env of [await at.agentEnv(), agent, server]) assert.equal(await printed(env, "echo up"), undefined);
		assert.deepEqual(verbsOf(await at.guest.calls()), ["query"]);
		// Whoever manages it starts it: both work again.
		await at.guest.set("instance", answerOf());
		assert.equal(await printed(await at.agentEnv(), "echo up"), "up");
		assert.equal(await printed((await at.serverHost()).env, "echo up"), "up");
		assert.deepEqual(verbsOf(await at.guest.calls()), ["exec", "query"]);
	},
);

it("ends both when the policy no longer allows the guest, or breaks", { skip: unable }, async (t) => {
	const at = await working(t, await pi(t, POLICY));
	const policies: readonly (readonly [string, "managed" | "blocked", RegExp])[] = [
		[JSON.stringify({ managed: { ...ALLOWED, project: "other" } }), "managed", /doesn't allow/],
		["{}", "blocked", /can't be used/],
	];
	for (const [text, kind, says] of policies) {
		const agent = await at.agentEnv();
		const server = (await at.serverHost()).env;
		for (const env of [agent, server]) assert.equal(await printed(env, "echo here"), "here");
		await at.guest.forget();
		await at.policy(text, kind, "other");
		await assert.rejects(at.agentEnv(), says);
		assert.equal(await printed(agent, "echo still"), undefined);
		await eventually(
			"the server's connection closed",
			async () => (await printed(server, "echo still")) === undefined,
		);
		await assert.rejects(at.serverHost(), says);
		assert.deepEqual(await at.guest.calls(), []);
		await at.policy(POLICY, "managed");
		await eventually("the server lets the guest in again", () =>
			at.serverHost().then(
				() => true,
				() => false,
			),
		);
	}
});

it(
	"keeps an enrollment and lets the guest in at once after a restart; a policy saved again ends nothing",
	{ skip: unable },
	async (t) => {
		const first = await pi(t, POLICY);
		const machine = await first.make(first.owner);
		await first.server.stop(context);
		const at = await pi(t, POLICY, first.guest, first.server.dataDir);
		const { env } = await hostOf(at.server, at.root, machine);
		assert.equal(await printed(env, "echo here"), "here");
		const { problems } = await at.server.host.get(IncusStore, {}, context);
		assert.equal((await problems.get(machine, context))?.problem ?? null, null);
		await at.policy(` ${POLICY}\n`, "managed");
		const runtime = await at.server.host.registry(ServerRuntime, context);
		await runtime.value.config.check(context);
		await at.guest.forget();
		assert.equal(await printed(env, "echo still"), "still");
		assert.deepEqual(await at.guest.calls(), [], "the same connection");
	},
);

it("gives an agent no target, and asks Incus nothing for it, once it lost Work", async (t) => {
	const at = await working(t, await pi(t, POLICY));
	const agent = { kind: "worker", session: at.session.session } as const;
	const target = () =>
		at.server.host.root(
			async (ctx) => (await ctx.get(IncusTargets, { workspace: at.workspace, machine: at.machine })).target(ctx),
			context,
			{ principal: agent },
		);
	assert.deepEqual(await target(), { kind: "managed", place: PLACE, user: USER, pin: PIN });
	await at.server.host.root(
		async (ctx) => {
			const here = await ctx.get(Workspace, { workspace: at.workspace });
			await here.setRole!(
				{ thing: at.machine, party: { kind: "agent", session: agent.session }, role: "none" },
				ctx,
			);
		},
		context,
		{ principal: at.owner },
	);
	await at.guest.forget();
	await assert.rejects(target(), (error) => isChordError(error) && JSON.stringify(error.details).includes("notAgent"));
	await assert.rejects(at.agentEnv());
	assert.deepEqual(await at.guest.calls(), []);
});

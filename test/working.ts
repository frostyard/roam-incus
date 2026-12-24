// A session at work in an enrolled instance: its agent's way in through the worker, and the server's own, for the tests
// of managed mode in use, on a stand-in guest and on a real one.

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context, until, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { MachineConnections, type MachineHost, reachMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { builtInPlugin, ids, type TestServer, testHarness } from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { IncusInstance, type IncusInstanceId } from "../contract.ts";
import { IncusStore } from "../store.ts";
import { INPUT, type Pi, PLUGIN } from "./pi.ts";

/** A session on `at`'s server, whose agent works in the instance an owner enrolled as `input`. */
export async function working(t: TestContext, at: Pi, input = INPUT) {
	const session = await testHarness(at.server, { plugins: [PLUGIN, builtInPlugin("environments")] }, context);
	t.after(() => session.close(context));
	const { workspace } = session;
	const machine = await at.make(at.owner, input, workspace);
	await session.held(machine, (held) => held.granted.has("work"), context);
	const entries = await session.host.registry(MachineEnvs, context);
	const entry = (await until(entries, (now) => now.has(IncusInstance.name), context)).get(IncusInstance.name)!;
	/** The agent's environment, asked for anew as each of its commands does. */
	const agentEnv = () =>
		entry.env(machine, workspace, { machine, folder: ids.folder("/srv") }, withChordHost(session.host, context));
	const serverHost = () => hostOf(at.server, workspace, machine);
	/** The machine's last problem, as Settings has it. */
	const problem = () =>
		at.server.host.root(
			async (ctx) => (await (await ctx.get(IncusStore, {})).problems.get(machine, ctx))?.problem?.message.key,
			context,
		);
	return { ...at, session, workspace, machine, agentEnv, serverHost, problem };
}

/** The server's host for `machine`, connected and kept by Roam's keeper. */
export async function hostOf(
	server: TestServer,
	workspace: WorkspaceId,
	machine: IncusInstanceId,
): Promise<MachineHost> {
	const keep = await server.host.registry(MachineConnections, context);
	return server.host.root(async (ctx) => {
		const host = await reachMachine(await ctx.get(Things, {}), keep.value, workspace, machine, ctx);
		assert.ok(host);
		return host;
	}, context);
}

/** An environment, as far as these tests use one. */
type Runs = Pick<MachineHost["env"], "exec">;

/** What `script` prints in `env`, or `undefined` when it can't run there. */
export async function printed(env: Runs, script: string): Promise<string | undefined> {
	const text: string[] = [];
	const ran = await env.exec(["sh", "-c", script], { cwd: "/srv", onOutput: (part) => void text.push(part) }, context);
	return ran.ok && ran.value.exitCode === 0 ? text.join("").trim() : undefined;
}

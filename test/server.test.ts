// The Incus instance kind on the server, beside the things and environments plugins (no Incus needed): only an owner
// chooses an instance, in a make and in a change; an Editor turns Start when needed; a session's agent gets the target
// while it has Work there, nobody else; and the worker's facet builds and loads.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	defineFacet,
	type FacetHost,
	isChordError,
	type PiRoamPrincipal,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import {
	builtInPlugin,
	ids,
	type KindServer,
	kindServer,
	owner as machineOwner,
	pluginFacet,
	serveConfigFiles,
	standInConfig,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { IncusInstance, type IncusInstanceId } from "../contract.ts";
import { IncusTargets } from "../own.ts";
import { incusPlugin } from "../plugin.ts";
import incusServer from "../server.ts";

type Person = Extract<PiRoamPrincipal, { kind: "person" }>;

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ADDRESS = { remote: "local", project: "lab", instance: "dev" };

let k: KindServer<typeof IncusInstance>;

beforeEach(async () => {
	const runtime = defineFacet((host: FacetHost<PiRoamPrincipal>) => {
		// The plugin declares a config file of its own.
		serveConfigFiles(host);
		host.serve(ServerRuntime, {
			// A stand-in: what the things and environments plugins read of it.
			compose: () =>
				({
					machine: { user: "ann", hostname: "test" },
					config: standInConfig(),
					dataDir: ROOT,
				}) as unknown as ServerRuntime,
		});
	});
	k = await kindServer({ name: incusPlugin.name, root: ROOT, server: incusServer }, IncusInstance, context, [
		{ name: "pi.server", facet: runtime },
		await pluginFacet(builtInPlugin("environments"), "server", context),
	]);
});
afterEach(() => k.close());

/** Makes an instance in `workspace` as `by`. */
function makeAs(by: Person, workspace: WorkspaceId = k.pi): Promise<IncusInstanceId> {
	const input = { address: ADDRESS, autoStart: false };
	const make = { kind: IncusInstance.name, name: "dev", workspace, input };
	// The make made a thing of the instance kind.
	return k.things.make({ ...make, by: { kind: "person", person: by.person } }, context) as Promise<IncusInstanceId>;
}

/** The machine's owner, as a principal. */
async function owner(): Promise<Person> {
	const { person, name } = await machineOwner(k, context);
	return { kind: "person", person, name };
}

/** The message key `promise` was refused with, or `admitted`. */
async function refusal(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "admitted";
	} catch (error) {
		if (!isChordError(error)) throw error;
		return (
			(error.details as { readonly message?: { readonly key?: string } } | undefined)?.message?.key ?? error.code
		);
	}
}

it("lets only an owner choose the instance, and an Editor turn Start when needed", async () => {
	const ann = await k.person("Ann");
	assert.equal(await refusal(makeAs(ann)), "ownerOnly");
	const dev = await makeAs(await owner());
	await k.holding(ann, k.pi, dev, async (ref, ctx) => {
		await until(ref.address!, (address) => address.instance === "dev", within("the address", ctx));
		assert.equal(await refusal(ref.setAddress!({ address: { ...ADDRESS, instance: "other" } }, ctx)), "ownerOnly");
		await ref.setAutoStart!({ on: true }, ctx);
		await until(ref.autoStart!, (on) => on, within("Start when needed", ctx));
	});
});

it("gives its target to a session's agent with Work there, to nobody else", async () => {
	const session = ids.session("s1");
	const workspace = await k.workspace(session);
	const ann = await k.person("Ann", workspace);
	const dev = await makeAs(await owner(), workspace);
	const agent: PiRoamPrincipal = { kind: "worker", session };
	const target = (principal: PiRoamPrincipal) =>
		k.host.root(async (ctx) => (await ctx.get(IncusTargets, { workspace, machine: dev })).target(ctx), context, {
			principal,
		});
	assert.deepEqual(await target(agent), { kind: "personal", address: ADDRESS, autoStart: false });
	assert.equal(await refusal(target(ann)), "notAgent");
	await k.role(workspace, dev, { kind: "agent", session }, "none");
	assert.equal(await refusal(target(agent)), "notAgent", "Work withheld");
});

it("builds and loads its worker facet", async () => {
	assert.ok(await k.worker(ids.session("s1")));
});

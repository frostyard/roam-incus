// Managed mode on the server, through Roam's real one: who may enroll what, that nobody changes a machine after, what the
// picker asks, and what becomes of machines when the policy comes, goes or breaks.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context, isChordError, type Reference, until } from "@earendil-works/pi-roam/v1";
import { Things } from "@earendil-works/pi-roam/v1/server";
import { person, within } from "@earendil-works/pi-roam/v1/testing";
import { IncusInstance, type IncusInstanceId, type InstanceInput } from "../contract.ts";
import { IncusInstances } from "../own.ts";
import { targetOf } from "../policy.ts";
import { IncusStore } from "../store.ts";
import { answerOf, OTHER, PIN, PLACE, SECRET, USER } from "./guest.ts";
import { eventually, INPUT, type Person, type Pi, POLICY, pi } from "./pi.ts";

const QUERY = ["query", "local:/1.0/instances/dev?recursion=1&project=lab"];
const LIST = ["query", "local:/1.0/instances?recursion=1&project=lab"];

/** The message key `promise` was refused with, or `admitted`. */
async function refusal(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
		return "admitted";
	} catch (error) {
		if (!isChordError(error)) throw error;
		assert.doesNotMatch(JSON.stringify([error.message, error.details]), new RegExp(SECRET));
		return (
			(error.details as { readonly message?: { readonly key?: string } } | undefined)?.message?.key ?? error.code
		);
	}
}

/** Runs `fn` with `machine` held by `who`. */
function as<T>(
	{ server, root }: Pi,
	who: Person,
	machine: IncusInstanceId,
	fn: (ref: Reference<typeof IncusInstance.contract>) => Promise<T>,
): Promise<T> {
	return server.host.root(
		async (ctx) => fn(await ctx.get(IncusInstance.contract, { workspace: root, thing: machine })),
		context,
		{ principal: who },
	);
}

/** What the store holds of `machine`: its data, its enrollment, and the target they make now. */
function kept(at: Pi, machine: IncusInstanceId) {
	return at.server.host.root(async (ctx) => {
		const store = await ctx.get(IncusStore, {});
		const stored = await store.instances.get(machine, ctx);
		const pin = (await store.enrollments.get(machine, ctx))?.pin ?? null;
		return { stored, pin, target: stored && targetOf(at.mode(), stored, pin) };
	}, context);
}

it("lets an owner enroll the guest as Incus has it, nobody else", async (t) => {
	const at = await pi(t, POLICY);
	const ann = await person(at.server, { name: "Ann", in: [at.root] }, context);
	assert.equal(await refusal(at.make(ann)), "ownerOnly");
	assert.equal(await refusal(at.make("server")), "ownerOnly", "server code neither");
	assert.deepEqual(await at.guest.calls(), []);
	// A stopped one can be enrolled: Incus knows it, and nothing starts it.
	await at.guest.set("instance", answerOf({ status_code: 102 }));
	const { stored, pin } = await kept(at, await at.make(at.owner));
	assert.deepEqual([stored, pin], [{ address: INPUT.address, autoStart: false }, PIN]);
	assert.deepEqual(await at.guest.calls(), [QUERY]);
	await at.guest.set("instance", answerOf({ generation: "" }));
	assert.equal(await refusal(at.make(at.owner)), "noIdentity");
	await at.guest.set("fails", `Error: ${SECRET}`);
	assert.equal(await refusal(at.make(at.owner)), "managedFailed");
});

it("refuses what the policy doesn't allow before it asks Incus, whatever a page sends", async (t) => {
	const at = await pi(t, POLICY);
	const to = (address: object): InstanceInput => ({ ...INPUT, address: { ...INPUT.address, ...address } });
	const { user: _user, ...nobody } = INPUT.address;
	const refused: readonly (readonly [InstanceInput, string])[] = [
		[to({ remote: "far" }), "outOfScope"],
		[to({ project: "default" }), "outOfScope"],
		[to({ user: "root" }), "outOfScope"],
		[to({ user: "other" }), "outOfScope"],
		[{ ...INPUT, address: nobody }, "outOfScope"],
		[{ ...INPUT, autoStart: true }, "locked"],
	];
	for (const [input, key] of refused) assert.equal(await refusal(at.make(at.owner, input)), key);
	assert.deepEqual(await at.guest.calls(), []);
});

it("lets neither an owner nor an Editor change a machine: not its instance, its user or its start", async (t) => {
	const at = await pi(t, POLICY);
	const machine = await at.make(at.owner);
	const before = await kept(at, machine);
	const ann = await person(at.server, { name: "Ann", in: [at.root] }, context);
	for (const who of [at.owner, ann])
		await as(at, who, machine, async (ref) => {
			await until(ref.locked!, (locked) => locked, within("the settings locked", context));
			for (const address of [{ ...INPUT.address, instance: "other" }, { ...PLACE }, INPUT.address])
				assert.equal(await refusal(ref.setAddress!({ address }, context)), "locked");
			for (const on of [true, false]) assert.equal(await refusal(ref.setAutoStart!({ on }, context)), "locked");
		});
	assert.deepEqual(await kept(at, machine), before);
});

it("asks only for the project's instances for the picker, and shows owners no more than names", async (t) => {
	const at = await pi(t, POLICY);
	const elsewhere = answerOf().replace('"project":"lab"', '"project":"default"');
	await at.guest.set("list", `[${answerOf()},${elsewhere}]`);
	const list = (who: Person) =>
		at.server.host.root(async (ctx) => (await ctx.get(IncusInstances, {})).list(ctx), context, { principal: who });
	assert.deepEqual(await list(at.owner), {
		found: [{ ...PLACE, type: "container", status: "Running" }],
		unreachable: [],
		managed: { user: USER },
	});
	assert.deepEqual(await at.guest.calls(), [LIST]);
	const ann = await person(at.server, { name: "Ann", in: [at.root] }, context);
	assert.notEqual(await refusal(list(ann)), "admitted");
	await at.guest.set("fails", `Error: ${SECRET}`);
	assert.equal(await refusal(list(at.owner)), "managedFailed");
	await at.policy("{}", "blocked");
	await at.guest.forget();
	assert.equal(await refusal(list(at.owner)), "policyBroken");
	assert.equal(await refusal(at.make(at.owner)), "policyBroken");
	assert.deepEqual(await at.guest.calls(), []);
});

it("keeps a machine from before the policy as it was, unused until the policy goes", async (t) => {
	const at = await pi(t, undefined);
	const input = { ...INPUT, autoStart: true };
	const old = await at.make(at.owner, input);
	const personal = await kept(at, old);
	assert.deepEqual(personal.target, { kind: "personal", ...input });
	await at.policy(POLICY, "managed");
	assert.deepEqual((await kept(at, old)).target, { kind: "refused", why: "notEnrolled" });
	await as(at, at.owner, old, async (ref) => {
		assert.equal(await refusal(ref.setAutoStart!({ on: true }, context)), "locked");
	});
	const enrolled = await at.make(at.owner);
	await at.policy(undefined, "personal");
	assert.deepEqual(await kept(at, old), personal);
	assert.deepEqual((await kept(at, enrolled)).target, { kind: "refused", why: "policyGone" });
	await as(at, at.owner, enrolled, async (ref) => {
		assert.equal(
			await refusal(ref.setAutoStart!({ on: true }, context)),
			"locked",
			"its policy's going opens nothing",
		);
	});
});

it("forgets a deleted machine without a word to Incus", async (t) => {
	const at = await pi(t, POLICY);
	const machine = await at.make(at.owner);
	await at.guest.forget();
	await at.server.host.root(async (ctx) => (await ctx.get(Things, {})).remove({ thing: machine }, ctx), context);
	await eventually("the machine forgotten", async () => {
		const { stored, pin } = await kept(at, machine);
		return stored === undefined && pin === null;
	});
	assert.deepEqual(await at.guest.calls(), []);
	// The name is free again for the instance that stands there now: another machine, another enrollment.
	await at.guest.set("instance", answerOf({ uuid: OTHER, generation: OTHER }));
	assert.deepEqual((await kept(at, await at.make(at.owner))).pin, { ...PIN, uuid: OTHER, generation: OTHER });
});

// The page's parts on page stand-ins: the make form (what the picker offers, a user name checked before it is sent,
// someone who is no owner told why) and Settings (a failure's details, the user changed, a refusal shown).

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, deny, type Problem } from "@earendil-works/pi-roam/v1";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import {
	type PageStandIns,
	pageStandIns,
	type StandIn,
	standIn,
	standInValue,
} from "@earendil-works/pi-roam/v1/testing/page";
import { type MakeState, useThing } from "@earendil-works/pi-roam/v1/web";
import { waitFor } from "@testing-library/dom";
import { IncusInstance, type InstanceAddress, type InstanceInput } from "../contract.ts";
import { messages } from "../messages.ts";
import { type FoundInstance, IncusInstances } from "../own.ts";
import incusWeb, { InstanceMake, InstanceSettings } from "../web.tsx";

const pi = ids.workspace("pi");
const box = ids.thing("box", IncusInstance);
const DEV: FoundInstance = { remote: "local", project: "lab", instance: "dev", type: "container", status: "Stopped" };
const WINDOW: FoundInstance = {
	remote: "far",
	project: "default",
	instance: "window",
	type: "virtual-machine",
	status: "Running",
};
const BAD_USER = "That isn't a Linux user name: use lowercase letters, digits, - and _.";

let page: PageStandIns | undefined;
afterEach(async () => {
	const opened = page;
	page = undefined;
	await opened?.close(context);
});

/** The owners' list, answering `found` and `unreachable`, or refused as for someone who is no owner. */
function instances(
	found: FoundInstance[],
	unreachable: string[] = [],
	owner = true,
	managed: { user: string } | null = null,
): StandIn {
	const admission = owner ? allow({}) : deny("incus: owners only", messages.message("ownerOnly"));
	return {
		serve: (host) =>
			host.serve(IncusInstances, () => ({ list: async () => ({ found, unreachable, managed }) }), {
				admit: () => constant(admission),
			}),
	};
}

/** Opens the make form over `serve`; answers the page and the state the form last told its frame. */
async function make(serve: StandIn): Promise<{ on: PageStandIns; state: () => MakeState<InstanceInput> | undefined }> {
	const on = await pageStandIns(
		{ serve: [serve], builtIns: ["things"], facets: [{ name: "incus", facet: incusWeb }] },
		context,
	);
	page = on;
	let last: MakeState<InstanceInput> | undefined;
	const onState = (state: MakeState<InstanceInput>) => {
		last = state;
	};
	on.render(<InstanceMake blocked={false} onState={onState} workspace={pi} />);
	return { on, state: () => last };
}

describe("the make form", () => {
	it("offers every instance found, names a silent remote, and hands over the one picked", async () => {
		const { on, state } = await make(instances([DEV, WINDOW], ["offline"]));
		await on.user.click(await on.screen.findByRole("button", { name: /Choose an instance\./ }));
		await on.screen.findByText("window · virtual machine · far/default");
		assert.ok(on.screen.getByText("These Incus remotes didn't answer: offline."));
		await on.user.click(on.screen.getByText("dev · container · local/lab"));
		const address = { remote: "local", project: "lab", instance: "dev" };
		await waitFor(() =>
			assert.deepEqual(state(), { kind: "ready", input: { address, autoStart: true }, name: "dev" }),
		);
		const user = on.screen.getByPlaceholderText("root");
		await on.user.type(user, "Bad User");
		await waitFor(() => assert.deepEqual(state(), { kind: "missing", line: BAD_USER, name: "dev" }));
		await on.user.clear(user);
		await on.user.type(user, "ann");
		await on.user.click(on.screen.getByRole("switch"));
		await waitFor(() =>
			assert.deepEqual(state(), {
				kind: "ready",
				input: { address: { ...address, user: "ann" }, autoStart: false },
				name: "dev",
			}),
		);
		assert.deepEqual(on.errors, []);
	});

	it("offers the instance alone under a device policy, and hands over its user and no start", async () => {
		const { on, state } = await make(instances([DEV], [], true, { user: "agent" }));
		await on.user.click(await on.screen.findByRole("button", { name: /Choose an instance\./ }));
		await on.user.click(await on.screen.findByText("dev · container · local/lab"));
		const address = { remote: "local", project: "lab", instance: "dev", user: "agent" };
		await waitFor(() =>
			assert.deepEqual(state(), { kind: "ready", input: { address, autoStart: false }, name: "dev" }),
		);
		assert.ok(on.screen.getByText(/Agents and terminals run as agent inside the instance\. This installation's/));
		assert.equal(on.screen.queryByPlaceholderText("root"), null);
		assert.equal(on.screen.queryByRole("switch"), null);
		assert.deepEqual(on.errors, []);
	});

	it("says there is nothing to pick", async () => {
		const { state } = await make(instances([]));
		const line = "Incus has no instances here: create one first.";
		await waitFor(() => assert.deepEqual(state(), { kind: "missing", line }));
	});

	it("tells someone who is no owner why", async () => {
		const { state } = await make(instances([DEV], [], false));
		const line = "Only an owner may choose Incus instances: reaching Incus is as good as root on its host.";
		await waitFor(() => assert.deepEqual(state(), { kind: "missing", line }));
	});
});

/** The Settings part, held as its host holds it. */
function Settings() {
	const hold = useThing(IncusInstance, pi, box, []);
	return hold.kind === "ready" ? (
		<InstanceSettings held={hold.held} kept={null} readOnly={false} route={NO_ROUTE} thing={box} workspace={pi} />
	) : null;
}

/** A part's route: none. */
const NO_ROUTE = { value: undefined, inner: [], go: () => {}, replace: () => {} };

/** Opens Settings of a machine at `local:lab/dev` with `problem`, its `setAddress` answered by `saved`. */
async function settings(
	saved: (args: { address: InstanceAddress }) => Promise<null>,
	problem: Problem | null = null,
	locked = false,
): Promise<PageStandIns> {
	const address = standInValue<InstanceAddress>({ remote: "local", project: "lab", instance: "dev", user: "ann" });
	const on = await pageStandIns(
		{
			builtIns: ["things", "preferences", "environments"],
			tree: {
				workspace: pi,
				kind: ids.kind("pi.things.pi"),
				name: "Pi",
				things: [{ thing: box, kind: IncusInstance.name, name: "dev", ticks: ["read", "use", "edit"] }],
			},
			facets: [{ name: "incus", facet: incusWeb }],
			serve: [
				standIn(IncusInstance, ({ self }) => ({
					status: constant(problem === null ? ("ready" as const) : ("unavailable" as const)),
					address: () => address.watch(self),
					autoStart: () => constant(true),
					problem: () => constant(problem),
					locked: () => constant(locked),
					setAddress: async (args) => {
						await saved(args);
						address.set(args.address);
						return null;
					},
					setAutoStart: async () => null,
				})),
			],
		},
		context,
	);
	page = on;
	// jsdom has no animations; the details' code snippet asks for them.
	Element.prototype.getAnimations = () => [];
	on.render(<Settings />);
	await on.screen.findByText("local:lab/dev");
	return on;
}

describe("Settings", () => {
	it("checks the user typed, then saves it", async () => {
		const sent: InstanceAddress[] = [];
		const on = await settings(async ({ address }) => {
			sent.push(address);
			return null;
		});
		const user = on.screen.getByPlaceholderText("root");
		await on.user.clear(user);
		await on.user.type(user, "Bad User{Enter}");
		await on.screen.findByText(BAD_USER);
		assert.equal((on.screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled, true);
		assert.deepEqual(sent, [], "nothing sent");
		// Empty: root, so the address keeps no user.
		await on.user.clear(user);
		await on.user.click(on.screen.getByRole("button", { name: "Save" }));
		await waitFor(() => assert.equal(on.screen.queryByRole("button", { name: "Save" }), null));
		assert.deepEqual(sent, [{ remote: "local", project: "lab", instance: "dev" }]);
		assert.deepEqual(on.errors, []);
	});

	it("shows the last problem with Incus's own words, and a refused save", async () => {
		const on = await settings(
			async () => {
				throw new Error("not yours to change");
			},
			{ message: messages.message("connectFailed"), details: "Error: overloaded" },
		);
		await on.screen.findByText(/Unavailable · Couldn't connect to the instance/);
		assert.equal(on.screen.queryByText("Error: overloaded"), null, "folded");
		await on.user.click(on.screen.getByRole("button", { name: "Details" }));
		await on.screen.findByText("Error: overloaded");
		await on.user.type(on.screen.getByPlaceholderText("root"), "a{Enter}");
		await on.screen.findByText("not yours to change");
		assert.ok(on.screen.getByRole("button", { name: "Save" }), "still to save");
	});

	it("offers nothing to change under a device policy, and still says how the machine is", async () => {
		const on = await settings(async () => null, { message: messages.message("replaced"), details: "" }, true);
		await on.screen.findByText(/Unavailable · The instance was made anew/);
		assert.ok(on.screen.getByText(/run as ann inside the instance\. This installation's device policy decides/));
		assert.equal(on.screen.queryByPlaceholderText("root"), null);
		assert.equal(on.screen.queryByRole("switch"), null);
		assert.equal(on.screen.queryByRole("button", { name: /Save|Details/ }), null);
		assert.deepEqual(on.errors, []);
	});
});

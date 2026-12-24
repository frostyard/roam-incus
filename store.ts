// The plugin's data on the server (`bjk.incus.store`): each instance's address and setting, and its last problem.
// It checks no caller: `instance.ts` does.

import {
	bool,
	type FacetHost,
	keyed,
	method,
	nul,
	obj,
	opt,
	type PiRoamPrincipal,
	Problem,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { IncusInstanceId, InstanceAddress } from "./contract.ts";
import { Pin } from "./own.ts";
import { incusPlugin } from "./plugin.ts";

/** An instance's stored data: the contract's address, unbounded (the arguments' schemas bound it). */
const Stored = obj({
	address: obj({ remote: str(), project: str(), instance: str(), user: opt(str()) }),
	autoStart: bool(),
});

/** An instance's stored data (see `Stored`). */
export type StoredInstance = Static<typeof Stored>;

/** Every instance's data, by its id; absent until made. */
const Instances = incusPlugin.document("instances", {
	schema: Stored,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ address: { remote: "", project: "", instance: "" }, autoStart: false }),
	checkpointWhen: () => true,
});

/** What an instance was enrolled as in managed mode (`null`: made in personal mode, or before there was managed mode). */
const Enrolled = obj({ pin: union([Pin, nul()]) });

/** Each instance's enrollment, in a document of its own: instances stored before it keep their data as it is. */
const Enrollments = incusPlugin.document("enrollments", {
	schema: Enrolled,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ pin: null }),
	checkpointWhen: () => true,
});

/** An instance's last connection problem (`null`: its last connection worked). */
const LastProblem = obj({ problem: union([Problem, nul()]) });

/** Each instance's last problem, in memory: a restart forgets it until the next connection. */
const Problems = incusPlugin.document("problems", {
	schema: LastProblem,
	version: 1,
	keyed: true,
	initial: () => ({ problem: null }),
});

/** The instances' data and its writes. */
export const IncusStore = incusPlugin.local("store", {
	version: 1,
	params: {},
	members: {
		instances: keyed(Stored),
		enrollments: keyed(Enrolled),
		problems: keyed(LastProblem),
		/** Writes what instance `thing` is enrolled as. */
		enroll: method(obj({ thing: IncusInstanceId, pin: Pin })),
		/** Writes instance `thing`'s address. */
		setAddress: method(obj({ thing: IncusInstanceId, address: InstanceAddress })),
		/** Writes whether Pi starts instance `thing`. */
		setAutoStart: method(obj({ thing: IncusInstanceId, on: bool() })),
		/** Records instance `thing`'s last connection problem. */
		report: method(obj({ thing: IncusInstanceId, problem: union([Problem, nul()]) })),
		/** Removes what is kept of instance `thing`. Safe to repeat. */
		clear: method(obj({ thing: IncusInstanceId })),
	},
});

/** Serves `IncusStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(IncusStore, (_params, self) => {
		const instances = self.document(Instances);
		const enrollments = self.document(Enrollments);
		const problems = self.document(Problems);
		return {
			instances,
			enrollments,
			problems,
			enroll: async ({ thing, pin }, ctx) => {
				await enrollments.change(
					thing,
					(draft) => {
						draft.pin = pin;
					},
					ctx,
				);
				return null;
			},
			setAddress: async ({ thing, address }, ctx) => {
				await instances.change(
					thing,
					(draft) => {
						draft.address = address;
					},
					ctx,
				);
				return null;
			},
			setAutoStart: async ({ thing, on }, ctx) => {
				await instances.change(
					thing,
					(draft) => {
						draft.autoStart = on;
					},
					ctx,
				);
				return null;
			},
			report: async ({ thing, problem }, ctx) => {
				await problems.change(
					thing,
					(draft) => {
						draft.problem = problem;
					},
					ctx,
				);
				return null;
			},
			clear: async ({ thing }, ctx) => {
				await instances.retire(thing, ctx);
				await enrollments.retire(thing, ctx);
				await problems.retire(thing, ctx);
				return null;
			},
		};
	});
}

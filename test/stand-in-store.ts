// A stand-in `IncusStore` and `IncusPolicy` for the connector: they answer one instance's data and keep what the
// connector reports of it, nothing else.

import type { Problem, Reference } from "@earendil-works/pi-roam/v1";
import type { incusConnector } from "../connector.ts";
import type { Pin, Refusal } from "../own.ts";
import type { IncusStore, StoredInstance } from "../store.ts";

/** The stand-ins, and what was reported to them last (`undefined`: nothing). */
export type StandInStore = {
	readonly stores: Parameters<typeof incusConnector>[0];
	/** The message key of the problem reported last. */
	readonly problem: () => string | undefined;
	/** That problem whole, as people see it. */
	readonly shown: () => Problem | null | undefined;
	/** Why the instance's use was ended, each time it was. */
	readonly refusals: readonly Refusal[];
};

/** Stand-ins holding `stored` as an instance's data, enrolled as `pin`. */
export function standInStore(stored: StoredInstance, pin: Pin | null = null): StandInStore {
	const reported: (Problem | null)[] = [];
	const refusals: Refusal[] = [];
	const store = {
		instances: { get: async () => stored },
		enrollments: { get: async () => ({ pin }) },
		report: async ({ problem }: { problem: Problem | null }) => {
			reported.push(problem);
			return null;
		},
	} as unknown as Reference<typeof IncusStore>;
	const policy = {
		refuse: async ({ why }: { why: Refusal }) => {
			refusals.push(why);
			return null;
		},
	};
	return {
		stores: { store, policy },
		problem: () => reported.at(-1)?.message.key,
		shown: () => reported.at(-1),
		refusals,
	};
}

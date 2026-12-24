// Which instances this Pi may use, as the device policy says it (`/etc/pi/bjk.incus.json` on Linux; target §28). Without
// the file: every instance the server's `incus` reaches (personal mode). With it: one project's instances, as one user
// who is not root, never started (managed mode). A file that isn't good now blocks them all.
// Only the device policy's file counts. It is root's, on a path that is root's; the Pi's own config folder is the server
// user's, so agents on This device could write it.

import {
	contribute,
	type FacetHost,
	lit,
	method,
	obj,
	type PiRoamPrincipal,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import {
	type ConfigEntryReport,
	type ConfigState,
	configFile,
	defineConfigFile,
} from "@earendil-works/pi-roam/v1/server";
import { reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { IncusInstanceId, type InstanceAddress, USER_NAME, WORD } from "./contract.ts";
import { messages } from "./messages.ts";
import { type IncusTarget, type Pin, Refusal, type Refused } from "./own.ts";
import { incusPlugin } from "./plugin.ts";
import { IncusStore, type StoredInstance } from "./store.ts";

/** What managed mode allows: one project of one remote, as one user inside. */
const Allowed = obj({
	remote: str({ min: 1, max: 255, pattern: WORD }),
	project: str({ min: 1, max: 63, pattern: WORD }),
	user: str({ min: 1, max: 32, pattern: USER_NAME }),
});

/** What managed mode allows (see `Allowed`). */
export type Allowed = Static<typeof Allowed>;

/** The file: closed, and `managed` required, so a typo or an empty file blocks rather than allows. */
const PolicyFile = obj({ managed: Allowed });

/** How this Pi uses Incus now. */
const Mode = union([
	obj({ kind: lit("personal") }),
	obj({ kind: lit("managed"), allowed: Allowed }),
	obj({ kind: lit("blocked") }),
]);

/** How this Pi uses Incus now (see `Mode`). */
export type Mode = Static<typeof Mode>;

/** Personal mode. */
export const PERSONAL: Mode = { kind: "personal" };

/** No instance at all: the device policy's file is there and can't be used. */
const BLOCKED: Mode = { kind: "blocked" };

/** Who reports the file's entries: `pi-roam config check` waits for it. */
const REPORTER = incusPlugin.id("policy-report");

/** The file as the config reader finds, checks and watches it. */
export const IncusPolicyFile = defineConfigFile({
	name: "bjk.incus.json",
	format: "jsonc",
	schema: PolicyFile,
	// Names, no secrets.
	display: { "/managed/remote": "value", "/managed/project": "value", "/managed/user": "value" },
	reporters: [REPORTER],
});

/** The mode, live, and the end of an instance's use. */
export const IncusPolicy = incusPlugin.local("policy", {
	version: 1,
	params: {},
	members: {
		mode: Mode,
		/** Notes why Pi stopped using instance `thing` for its Settings, and ends the server's connection to it. */
		refuse: method(obj({ thing: IncusInstanceId, why: Refusal })),
	},
});

/** Serves `IncusPolicy` on `host`, and reports each generation of the file (the facet declares it: `server.ts`). */
export function servePolicy(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(IncusPolicy, (_params, self) => {
		const file = self.follow(configFile(self, IncusPolicyFile).attach);
		return {
			mode: self.derive([file], ([state]) => modeOf(state)),
			refuse: async ({ thing, why }, ctx) => {
				const problem = { message: messages.message(why), details: "" };
				await (await ctx.get(IncusStore, {})).report({ thing, problem }, ctx);
				await reconnectMachine(thing, ctx);
				return null;
			},
		};
	});
	contribute(host, REPORTER, (own) => {
		const file = configFile(own, IncusPolicyFile);
		own.on(own.follow(file.attach), ({ value: state }) => {
			file.report({ generation: state.generation, reporter: REPORTER, entries: reportOf(state) });
		});
	});
}

/** The file's state, both layers. */
type PolicyState = ConfigState<Static<typeof PolicyFile>, Static<typeof PolicyFile>>;

/** The mode the file's state says. */
export function modeOf({ layers: { admin, pi }, problems }: PolicyState): Mode {
	// The reader goes on with a source's last good value while its bytes are bad, and leaves out one that never was good:
	// what the policy says now isn't known then.
	if (problems.some(({ layer }) => layer === "admin")) return BLOCKED;
	switch (admin.kind) {
		case "unreadable":
			return BLOCKED;
		case "absent":
			// A policy in the Pi's own folder was meant to limit this Pi and can't: better none than all.
			return pi.kind === "absent" ? PERSONAL : BLOCKED;
		case "read":
			return admin.value.managed.user === "root" ? BLOCKED : { kind: "managed", allowed: admin.value.managed };
	}
}

/** The plugin's report of a generation. */
function reportOf(state: PolicyState): ConfigEntryReport[] {
	const entries: ConfigEntryReport[] = [];
	const mode = modeOf(state);
	if (mode.kind === "managed")
		entries.push({ at: "/managed", layer: "admin", status: "applied", text: "Incus machines: this project only" });
	if (mode.kind === "blocked")
		entries.push({
			at: "/",
			status: "not-applied",
			text: "no Incus machine works until the device policy's file is good",
		});
	if (state.layers.pi.kind !== "absent")
		entries.push({ at: "/", layer: "pi", status: "not-applied", text: "only the device policy may say this" });
	return entries;
}

/** What a connection to an instance stored as `stored`, enrolled as `pin`, is made with in `mode`, or why there is none. */
export function targetOf(mode: Mode, stored: StoredInstance, pin: Pin | null): IncusTarget | Refused {
	switch (mode.kind) {
		case "blocked":
			return refused("policyBroken");
		case "personal":
			// Enrolled under a policy that is gone: what it allowed isn't widened by its going.
			return pin === null ? { kind: "personal", ...stored } : refused("policyGone");
		case "managed": {
			if (pin === null) return refused("notEnrolled");
			if (!allows(mode.allowed, stored.address)) return refused("outOfScope");
			const { remote, project, instance } = stored.address;
			return { kind: "managed", place: { remote, project, instance }, user: mode.allowed.user, pin };
		}
	}
}

/** Whether `address` is within `allowed`: its project, as its user. */
export function allows({ remote, project, user }: Allowed, address: InstanceAddress): boolean {
	return address.remote === remote && address.project === project && address.user === user;
}

/** The answer that there is no target. */
export function refused(why: Refusal): Refused {
	return { kind: "refused", why };
}

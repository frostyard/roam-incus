// The Incus instance kind on the server (`thingServer`): its object over the store, and its hooks.
// Which instance a machine is, is an owner's to say: the server's `incus` reaches every instance, and through a
// privileged one its host. Under a device policy (`policy.ts`) an owner enrolls one it allows, as it stands then, and
// nobody changes it after. Deleting the machine only forgets it in Pi; the instance itself stays.

import { type Ctx, type FacetHost, forbidden, type PersonId, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { callerKey, OwnerAccess, thingServer } from "@earendil-works/pi-roam/v1/server";
import { machineGone, machineStatus, reconnectMachine } from "@earendil-works/pi-roam/v1/server/environments";
import { IncusInstance, type InstanceInput } from "./contract.ts";
import { inOwnWords, pinOf } from "./managed.ts";
import { english, type MessageKey, messages } from "./messages.ts";
import type { Pin } from "./own.ts";
import { type Allowed, allows, IncusPolicy } from "./policy.ts";
import { IncusStore } from "./store.ts";

/** Serves the Incus instance kind on `host`. */
export function serveInstance(host: FacetHost<PiRoamPrincipal>): void {
	thingServer(host, IncusInstance, {
		// Device policy may restrict making machines.
		policy: { restrict: {} },
		implement: ({ thing, caller, self }) => {
			const store = self.get(IncusStore, {});
			const value = store.instances.at(thing);
			const problem = store.problems.at(thing);
			const enrolled = store.enrollments.at(thing);
			const policy = self.get(IncusPolicy, {});
			const locked = self.derive(
				[policy.mode, enrolled],
				([mode, { pin }]) => mode.kind !== "personal" || pin !== null,
			);
			return {
				status: machineStatus(self, thing),
				address: () => self.derive([value], ([stored]) => stored.address),
				autoStart: () => self.derive([value], ([stored]) => stored.autoStart),
				problem: () => self.derive([problem], ([last]) => last.problem),
				locked: () => locked,
				setAddress: async ({ address }, ctx) => {
					if (locked.value) throw refusal("locked");
					if (caller.kind === "person") await ownerOnly(caller.person, ctx);
					await store.setAddress({ thing, address }, ctx);
					await reconnectMachine(thing, ctx);
					return null;
				},
				setAutoStart: async ({ on }, ctx) => {
					if (locked.value) throw refusal("locked");
					await store.setAutoStart({ thing, on }, ctx);
					// An instance that is stopped now is tried again.
					await reconnectMachine(thing, ctx);
					return null;
				},
			};
		},
		making: async ({ thing, input, by }, ctx) => {
			const store = await ctx.get(IncusStore, {});
			const mode = (await ctx.get(IncusPolicy, {})).mode.value;
			switch (mode.kind) {
				case "personal":
					// Server code (a plugin's make) may; agents never make one (the contract's `make`).
					if (by.kind === "person") await ownerOnly(by.person, ctx);
					break;
				case "managed":
					// An owner's own act: server code may not.
					if (by.kind !== "person") throw refusal("ownerOnly");
					await ownerOnly(by.person, ctx);
					await store.enroll({ thing, pin: await enrollable(mode.allowed, input, ctx.abortSignal) }, ctx);
					break;
				case "blocked":
					throw refusal("policyBroken");
			}
			await store.setAddress({ thing, address: input.address }, ctx);
			await store.setAutoStart({ thing, on: input.autoStart }, ctx);
		},
		deleted: async (thing, ctx) => {
			await machineGone(thing, ctx);
			await (await ctx.get(IncusStore, {})).clear({ thing }, ctx);
		},
	});
}

/** What the instance `input` names stands as in Incus now, when `allowed` lets it be a machine; refused otherwise. */
async function enrollable(allowed: Allowed, { address, autoStart }: InstanceInput, signal?: AbortSignal): Promise<Pin> {
	if (autoStart) throw refusal("locked");
	if (!allows(allowed, address)) throw refusal("outOfScope");
	try {
		return await pinOf(address, signal);
	} catch (error) {
		const { message, says } = inOwnWords(error);
		throw forbidden(message, { message: says });
	}
}

/** The refusal that says message `key`. */
function refusal(key: MessageKey) {
	return forbidden(`incus: ${english(key)}`, { message: messages.message(key) });
}

/** Refuses `person` unless they are an owner. */
async function ownerOnly(person: PersonId, ctx: Ctx<PiRoamPrincipal>): Promise<void> {
	// A caller key reads the person's id alone (the name is no part of it).
	const access = await ctx.get(OwnerAccess, { callerKey: callerKey({ kind: "person", person, name: "" }) });
	if (access.owner.value) return;
	throw refusal("ownerOnly");
}

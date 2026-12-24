// `IncusTargets` on the server: a session's worker's way to an instance its agent works on.
// Admitted for the session's agent only, live, while the machine rule lets it Work there.

import {
	type Admission,
	type AdmitSelf,
	allow,
	type Ctx,
	constant,
	deny,
	type FacetHost,
	invalid,
	type PiRoamPrincipal,
	type Watchable,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { machineAvailable } from "@earendil-works/pi-roam/v1/server/environments";
import { IncusInstance, type IncusInstanceId } from "./contract.ts";
import { checkPin, inOwnWords, refusalOf } from "./managed.ts";
import { messages } from "./messages.ts";
import { IncusTargets, type ManagedTarget, type Refused } from "./own.ts";
import { IncusPolicy, refused, targetOf } from "./policy.ts";
import { IncusStore } from "./store.ts";

/** Serves `IncusTargets` on `host`. */
export function serveTargets(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		IncusTargets,
		({ machine }, _principal, _admitted, self) => {
			const store = self.get(IncusStore, {});
			const policy = self.get(IncusPolicy, {});
			const stored = store.instances.at(machine);
			const enrolled = store.enrollments.at(machine);
			return {
				target: async (ctx) => {
					const target = targetOf(policy.mode.value, stored.value, enrolled.value.pin);
					return target.kind === "managed" ? checked(machine, target, ctx) : target;
				},
			};
		},
		{ admit: admitWorking },
	);
}

/**
 * `target` while the enrolled instance stands there, asked of Incus at each use; another one ends every connection: the
 * server's here, a worker's by the refusal it gets.
 */
async function checked(
	machine: IncusInstanceId,
	target: ManagedTarget,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<ManagedTarget | Refused> {
	try {
		await checkPin(target, ctx.abortSignal);
		return target;
	} catch (error) {
		const why = refusalOf(error);
		if (why === undefined) {
			const { message, says } = inOwnWords(error);
			throw invalid("args", message, { message: says });
		}
		await (await ctx.get(IncusPolicy, {})).refuse({ thing: machine, why }, ctx);
		return refused(why);
	}
}

/** The denial of a caller that is no agent with Work on the instance there. */
const NOT_WORKING: Admission<never> = deny(
	"incus: not an agent working on this instance here",
	messages.message("notAgent"),
);

/** An admitted agent's admission: one value, so an unchanged one re-admits nobody. */
const WORKING: Admission<Record<string, never>> = allow({});

/** `IncusTargets`' admission: an agent whose answer on `machine` in `workspace` is an instance's with Work, live. */
function admitWorking(
	{ workspace, machine }: { readonly workspace: WorkspaceId; readonly machine: IncusInstanceId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const caller = callerOfPrincipal(principal);
	if (caller.kind !== "agent") return constant(NOT_WORKING);
	return self.derive([givesTo(self, workspace, caller)], ([answers]) => {
		// `machine` is the caller's text: an inherited property of the answers object is no answer.
		const answer = Object.hasOwn(answers, machine) ? answers[machine] : undefined;
		return answer?.kind === IncusInstance.name && machineAvailable(caller, answer) ? WORKING : NOT_WORKING;
	});
}

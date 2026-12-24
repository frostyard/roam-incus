// `IncusInstances` on the server: the instances an owner may choose, for the picker. In personal mode every one the
// server's `incus` client sees, each remote asked on its own, so one that is offline leaves the others'; in managed mode
// the one project's the device policy names, nothing else asked.

import {
	arr,
	checkValue,
	type FacetHost,
	forbidden,
	map,
	obj,
	type PiRoamPrincipal,
	str,
} from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { InstanceType } from "./contract.ts";
import { incus, jsonOf } from "./incus.ts";
import { inOwnWords, said } from "./managed.ts";
import { type FoundInstance, IncusInstances, type Offered } from "./own.ts";
import { type Allowed, IncusPolicy, type Mode } from "./policy.ts";

/** Serves `IncusInstances` on `host`. */
export function serveInstances(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(
		IncusInstances,
		(_params, _principal, _admitted, self) => {
			const policy = self.get(IncusPolicy, {});
			return { list: () => listedIn(policy.mode.value) };
		},
		{ admit: admitOwner },
	);
}

/** The instances an owner may choose in `mode`. */
async function listedIn(mode: Mode): Promise<Offered> {
	try {
		switch (mode.kind) {
			case "personal":
				return { ...(await listed()), managed: null };
			case "managed":
				return { found: await allowedNow(mode.allowed), unreachable: [], managed: { user: mode.allowed.user } };
			case "blocked":
				throw said("policyBroken");
		}
	} catch (error) {
		if (mode.kind === "personal") throw error;
		const { message, says } = inOwnWords(error);
		throw forbidden(message, { message: says });
	}
}

/** The instances of the one project managed mode allows. */
async function allowedNow({ remote, project }: Allowed): Promise<FoundInstance[]> {
	const path = `/1.0/instances?recursion=1&project=${encodeURIComponent(project)}`;
	return foundIn(remote, await incus(["query", `${remote}:${path}`], { timeoutMs: 10_000 })).filter(
		(one) => one.project === project,
	);
}

/** The client's remotes, and an instance of its list: trust boundaries, only the fields read here. */
const Remotes = map(obj({ Protocol: str() }, { open: true }));
const Listed = arr(obj({ name: str(), project: str(), type: InstanceType, status: str() }, { open: true }));

/** Every remote's instances, by remote and name, and the remotes that didn't answer. */
async function listed(): Promise<{ found: FoundInstance[]; unreachable: string[] }> {
	const remotes = jsonOf(await incus(["remote", "list", "--format", "json"]));
	if (checkValue(Remotes, remotes) !== undefined) throw new Error("incus: unexpected list of remotes");
	// Image servers (`simplestreams`, `oci`) are remotes too.
	const names = Object.entries(remotes as { [name: string]: { Protocol: string } })
		.filter(([, { Protocol }]) => Protocol === "incus")
		.map(([name]) => name);
	const answers = await Promise.allSettled(names.map(instancesOf));
	return {
		found: answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : [])),
		unreachable: names.filter((_name, at) => answers[at]?.status === "rejected"),
	};
}

/** Remote `remote`'s instances, in every project. */
async function instancesOf(remote: string): Promise<FoundInstance[]> {
	return foundIn(
		remote,
		await incus(["list", `${remote}:`, "--all-projects", "--format", "json"], { timeoutMs: 10_000 }),
	);
}

/** Remote `remote`'s instances out of the list `text`, only what the picker shows of each. */
function foundIn(remote: string, text: string): FoundInstance[] {
	const list = jsonOf(text);
	if (checkValue(Listed, list) !== undefined) throw new Error(`incus: unexpected list of instances from ${remote}`);
	return (list as { name: string; project: string; type: FoundInstance["type"]; status: string }[]).map(
		({ name, project, type, status }) => ({ remote, project, instance: name, type, status }),
	);
}

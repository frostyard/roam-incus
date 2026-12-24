// A session's worker's connections to its instances (its `MachineEnvs` entry): one per instance, kept while the
// server's target for it stays the same. Every use asks the server first, so an agent that lost Work, or a changed
// address, counts from the next command on. In managed mode the server asks Incus each time too; its refusal closes the
// connection made before.

import type { Context, WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	Connection,
	type ConnectionFetch,
	chord,
	connectionFetch,
	envPathsOn,
	piEnvDaemons,
} from "@earendil-works/pi-roam/v1/worker";
import type { IncusInstanceId } from "./contract.ts";
import { connectTo } from "./incus-connection.ts";
import { said, samePin } from "./managed.ts";
import { type IncusTarget, IncusTargets, type Place } from "./own.ts";

/** An instance's connection on this worker, the target it was made for, and its fetch. */
type Kept = { readonly target: IncusTarget; readonly connection: Connection; readonly http: ConnectionFetch };

/** The worker's connections, one per instance, for the entry's object's life. */
export class IncusConnections {
	readonly #kept = new Map<IncusInstanceId, Kept>();
	#closed = false;

	/** Instance `machine`'s connection, held in `workspace`, for the target the server answers now. */
	async at(machine: IncusInstanceId, workspace: WorkspaceId, context: Context): Promise<Kept> {
		const target = await chord(
			async (ctx) => (await ctx.get(IncusTargets, { workspace, machine })).target(ctx),
			context,
		);
		// Closed while the lookup waited: a connection made now would outlive its owner.
		if (this.#closed) throw new Error("incus: the worker's connections closed");
		const kept = this.#kept.get(machine);
		if (target.kind === "refused") {
			this.#kept.delete(machine);
			if (kept !== undefined) closeKept(kept);
			throw said(target.why);
		}
		if (kept !== undefined && sameTarget(kept.target, target)) return kept;
		if (kept !== undefined) closeKept(kept);
		const { connection } = connectTo(target, { Connection, envPathsOn, piEnvDaemons });
		const next = { target, connection, http: connectionFetch(connection) };
		this.#kept.set(machine, next);
		return next;
	}

	/** Closes every connection, for good. */
	close(): void {
		this.#closed = true;
		for (const kept of this.#kept.values()) closeKept(kept);
		this.#kept.clear();
	}
}

/** Closes a kept connection, its fetch's program first. */
function closeKept({ connection, http }: Kept): void {
	http.close();
	connection.close();
}

/** Whether two targets are the same, field by field. */
function sameTarget(a: IncusTarget, b: IncusTarget): boolean {
	if (a.kind === "personal" && b.kind === "personal")
		return a.autoStart === b.autoStart && samePlace(a.address, b.address) && a.address.user === b.address.user;
	if (a.kind === "managed" && b.kind === "managed")
		return samePlace(a.place, b.place) && a.user === b.user && samePin(a.pin, b.pin);
	return false;
}

/** Whether two places are the same. */
function samePlace(a: Place, b: Place): boolean {
	return a.remote === b.remote && a.project === b.project && a.instance === b.instance;
}

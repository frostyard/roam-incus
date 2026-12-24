// The Incus instance's connector on the server (`MachineHosts`): connects, waits for the daemon's `hello`, and keeps
// what went wrong for the machine's Settings. The keeper caches the connection and closes what a connect opened.

import {
	BACKGROUND_CONTEXT,
	type Context,
	type Problem,
	type Reference,
	reportError,
} from "@earendil-works/pi-roam/v1";
import {
	Connection,
	connectionFetch,
	envPathsOn,
	piEnvDaemons,
	placedFolder,
	RemoteExecutionEnv,
	remoteUploadsDir,
} from "@earendil-works/pi-roam/v1/server";
import {
	keptTerminals,
	type MachineConnection,
	type MachineConnector,
	type MachineHost,
} from "@earendil-works/pi-roam/v1/server/environments";
import { IncusInstance, type IncusInstanceId } from "./contract.ts";
import { IncusError } from "./incus.ts";
import { connectTo, filesOf } from "./incus-connection.ts";
import { inOwnWords, refusalOf, said } from "./managed.ts";
import { messages } from "./messages.ts";
import { type IncusPolicy, type Mode, targetOf } from "./policy.ts";
import type { IncusStore } from "./store.ts";

/** What the connector works with: the instances' data, and the end of an instance's use. */
type Stores = {
	readonly store: Reference<typeof IncusStore>;
	readonly policy: Pick<Reference<typeof IncusPolicy>, "refuse">;
};

/** The Incus instance kind's connector, each connect made as `mode` says then. */
export function incusConnector(stores: Stores, mode: () => Mode): MachineConnector {
	return {
		kind: IncusInstance.name,
		// The keeper calls a kind's connector only for things of its kind.
		connect: (machine, context) => connectInstance(stores, mode(), machine as IncusInstanceId, context),
	};
}

/** Instance `machine`'s connection: its host, ready to use, and its end. */
async function connectInstance(
	{ store, policy }: Stores,
	mode: Mode,
	machine: IncusInstanceId,
	context: Context,
): Promise<MachineConnection> {
	const stored = await store.instances.get(machine, context);
	if (stored === undefined) throw new Error(`incus: no data for machine ${machine}`);
	const target = targetOf(mode, stored, (await store.enrollments.get(machine, context))?.pin ?? null);
	if (target.kind === "refused") {
		const error = said(target.why);
		await store.report({ thing: machine, problem: { message: error.says, details: "" } }, context);
		throw error;
	}
	let host: Omit<MachineHost, "fetch"> | undefined;
	// A start after the first is the connection's own, unseen by the keeper: one that finds another instance ends it.
	const failed = (error: unknown) => {
		const why = host === undefined || target.kind === "personal" ? undefined : refusalOf(error);
		if (why === undefined) return;
		policy
			.refuse({ thing: machine, why }, BACKGROUND_CONTEXT)
			.catch((error: unknown) => reportError("incus: ending a refused connection", error, BACKGROUND_CONTEXT));
	};
	const { connection, failure } = connectTo(target, { Connection, envPathsOn, piEnvDaemons }, failed);
	try {
		const info = await connection.info(context.abortSignal);
		const env = new RemoteExecutionEnv({ connection, id: filesOf(machine, target), cwd: "/" });
		const placed = await placedFolder(env, info.home, context);
		if (!placed.ok) throw placed.error;
		host = {
			env,
			hidden: [],
			platform: "posix",
			home: placed.value,
			uploads: remoteUploadsDir(info),
			terminals: keptTerminals(connection),
		};
	} catch (error) {
		connection.close();
		const problem = target.kind === "personal" ? problemOf(failure() ?? error) : ownProblemOf(failure());
		await store.report({ thing: machine, problem }, context);
		throw error;
	}
	await store.report({ thing: machine, problem: null }, context);
	const http = connectionFetch(connection);
	return {
		host: { ...host, fetch: http.fetch },
		close: () => {
			http.close();
			connection.close();
		},
	};
}

/** What a failed connection in managed mode says to a person: only why, never what Incus or the guest wrote. */
function ownProblemOf(failure: IncusError | undefined): Problem {
	return { message: inOwnWords(failure).says, details: "" };
}

/** What a failed connection says to a person: our words where we know the failure, Incus's own as the details. */
function problemOf(error: unknown): Problem {
	return {
		message: error instanceof IncusError ? error.says : messages.message("connectFailed"),
		details: error instanceof Error ? error.message : String(error),
	};
}

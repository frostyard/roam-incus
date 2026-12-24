// The plugin on a session's worker: the instance kind and its `MachineEnvs` entry, for the agents' tools in an instance.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { openProcess, RemoteExecutionEnv, remoteUploadsDir } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { IncusConnections } from "./connections.ts";
import { IncusInstance, type IncusInstanceId } from "./contract.ts";
import { filesOf } from "./incus-connection.ts";
import { incusPlugin } from "./plugin.ts";

export default defineFacet((host, self) => {
	thingHarness(self, IncusInstance);
	contribute(host, incusPlugin.id("envs"), (part) => {
		const connections = part.open(
			async () => new IncusConnections(),
			(opened) => opened.close(),
		);
		part.contribute(MachineEnvs, [
			{
				kind: IncusInstance.name,
				// The machine part asks a kind's entry only for machines of its kind.
				env: async (machine, workspace, location, context) => {
					const id = machine as IncusInstanceId;
					const { connection, target } = await connections.value.at(id, workspace, context);
					return new RemoteExecutionEnv({ connection, id: filesOf(id, target), cwd: location.folder });
				},
				process: async (machine, workspace, location, options, context) => {
					const { connection } = await connections.value.at(machine as IncusInstanceId, workspace, context);
					return openProcess(connection, { ...options, cwd: location.folder });
				},
				fetch: async (machine, workspace, input, init, context) => {
					const { http } = await connections.value.at(machine as IncusInstanceId, workspace, context);
					return http.fetch(input, init);
				},
				uploads: async (machine, workspace, context) => {
					const { connection } = await connections.value.at(machine as IncusInstanceId, workspace, context);
					return remoteUploadsDir(await connection.info(context.abortSignal));
				},
			},
		]);
	});
});

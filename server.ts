// The plugin on the server: the device policy's mode, the instance kind over its store, its connector, the workers'
// targets, the owners' picker.

import { contribute, defineFacet } from "@earendil-works/pi-roam/v1";
import { ConfigFiles } from "@earendil-works/pi-roam/v1/server";
import { MachineHosts } from "@earendil-works/pi-roam/v1/server/environments";
import { incusConnector } from "./connector.ts";
import { serveInstance } from "./instance.ts";
import { serveInstances } from "./instances.ts";
import { incusPlugin } from "./plugin.ts";
import { IncusPolicy, IncusPolicyFile, type Mode, servePolicy } from "./policy.ts";
import { IncusStore, serveStore } from "./store.ts";
import { serveTargets } from "./targets.ts";

export default defineFacet((host, self) => {
	self.contribute(ConfigFiles, [IncusPolicyFile]);
	servePolicy(host);
	serveStore(host);
	serveInstance(host);
	serveTargets(host);
	serveInstances(host);
	contribute(host, incusPlugin.id("connector"), (self) => {
		const policy = self.get(IncusPolicy, {});
		const stores = { store: self.get(IncusStore, {}), policy };
		// The mode the connects so far went by.
		let used: Mode | undefined;
		const mode = () => {
			used ??= policy.mode.value;
			return used;
		};
		const connector = self.writable(incusConnector(stores, mode));
		self.contribute(MachineHosts, connector);
		self.on(policy.mode, ({ value: now }) => {
			const changed = used !== undefined && used !== now;
			used = now;
			// Another connector: the keeper closes every connection the last one made.
			if (changed) connector.set(incusConnector(stores, mode));
		});
	});
});

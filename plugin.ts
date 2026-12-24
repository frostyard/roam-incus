// The maker of the plugin's names: each is `bjk.incus.<short>`. It imports nothing of the plugin's, so no cycle.

import { plugin } from "@earendil-works/pi-roam/v1";

/** The maker of the plugin's names. */
export const incusPlugin = plugin("bjk.incus");

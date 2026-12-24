// The Incus instance's contract: the kind `bjk.incus.instance`, a machine that is an Incus container or virtual machine.
// One kind for both: Incus says which one an instance is, so nobody chooses it here.

import {
	bool,
	editor,
	type IdOf,
	method,
	nul,
	obj,
	oneOf,
	opt,
	Problem,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { Machine } from "@earendil-works/pi-roam/v1/environments";
import { messages } from "./messages.ts";
import { incusPlugin } from "./plugin.ts";

/** What an instance is, in Incus's own words. */
export const InstanceType = oneOf("container", "virtual-machine");

/** What an instance is (see `InstanceType`). */
export type InstanceType = Static<typeof InstanceType>;

/** One word of an `incus` command line: no leading `-` (an option), no `:` or `/` (they split a name), no space. */
export const WORD = "^[^\\s:/\\x00-\\x1f\\x7f-][^\\s:/\\x00-\\x1f\\x7f]*$";

/** A Linux user name; the page checks it before it sends one. */
export const USER_NAME = "^[a-z_][a-z0-9_-]{0,31}$";

/** Where an instance is: a remote of the server user's `incus remote list`, its project and name, the user inside. */
export const InstanceAddress = obj({
	remote: str({ min: 1, max: 255, pattern: WORD }),
	project: str({ min: 1, max: 63, pattern: WORD }),
	instance: str({ min: 1, max: 63, pattern: "^[A-Za-z]([A-Za-z0-9-]*[A-Za-z0-9])?$" }),
	/** The user agents and terminals run as inside; none: root. */
	user: opt(str({ min: 1, max: 32, pattern: USER_NAME })),
});

/** Where an instance is (see `InstanceAddress`). */
export type InstanceAddress = Static<typeof InstanceAddress>;

/** What a make hands over: the instance, and whether Pi starts it when it is stopped. */
export const InstanceInput = obj({ address: InstanceAddress, autoStart: bool() });

/** What a make hands over (see `InstanceInput`). */
export type InstanceInput = Static<typeof InstanceInput>;

/**
 * An Incus instance as a machine. People make one; the server lets only owners (`instance.ts`), since reaching Incus
 * is as good as root on its host.
 */
export const IncusInstance = incusPlugin.thing("instance", {
	implements: Machine,
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: {
		address: InstanceAddress,
		autoStart: bool(),
		problem: union([Problem, nul()]),
		/** Whether the device policy decides all of this: then neither method below changes anything. */
		locked: bool(),
	},
	methods: {
		/** Points the machine at another instance or user (owners only). The connection starts over. */
		setAddress: method(obj({ address: InstanceAddress }), nul()),
		/** Whether Pi starts the instance when it needs it and it is stopped. */
		setAutoStart: method(obj({ on: bool() }), nul()),
	},
	ticks: {
		edit: {
			label: messages.message("tickEdit"),
			for: "people",
			gives: ["address", "autoStart", "problem", "locked", "setAddress", "setAutoStart"],
			atLeast: editor,
		},
	},
	input: InstanceInput,
});

/** An Incus instance's id. */
export type IncusInstanceId = IdOf<typeof IncusInstance>;

/** An Incus instance's id as a schema (see `IncusInstance`). */
export const IncusInstanceId = str<IncusInstanceId>({ min: 1, max: 200 });

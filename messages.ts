// The plugin's texts people see.

import { incusPlugin } from "./plugin.ts";

/** The plugin's texts in English, by key. */
const en = {
	instance: "Incus instance",
	tickEdit: "Edit",
	pick: "Instance",
	pickFirst: "Choose an instance.",
	looking: "Looking for instances…",
	noneFound: "Incus has no instances here: create one first.",
	option: (name: string, type: string, where: string) => `${name} · ${type} · ${where}`,
	container: "container",
	virtualMachine: "virtual machine",
	unreachable: (remotes: string) => `These Incus remotes didn't answer: ${remotes}.`,
	user: "User",
	userHint: "Who agents and terminals run as inside the instance; empty: root.",
	badUser: "That isn't a Linux user name: use lowercase letters, digits, - and _.",
	autoStart: "Start when needed",
	autoStartHint: "Pi starts the instance when it is stopped and something needs it.",
	save: "Save",
	status: "Status",
	ready: "Ready",
	unavailable: "Unavailable",
	ownerOnly: "Only an owner may choose Incus instances: reaching Incus is as good as root on its host.",
	notAgent: "Only a session's agent working on this machine may connect to it.",
	noIncus: "The incus command isn't on the server's machine, or not on its PATH.",
	noInstance: "Incus has no such instance: it was deleted, renamed or moved to another project.",
	stopped: 'The instance is stopped: start it, or turn on "Start when needed".',
	noAgent:
		"The virtual machine runs, but its Incus agent doesn't answer: install incus-agent in it, or wait for it to finish starting.",
	windows: "Pi can't work in Windows guests through Incus yet: add this one as an SSH host.",
	noUser: "The instance has no such user.",
	noDaemon: (arch: string) => `This Pi has no pi-env daemon for Linux on ${arch}.`,
	details: "Details",
	copied: "Copied",
	connectFailed: "Couldn't connect to the instance: the details say what Incus reported.",
	locked: "This installation's device policy decides which instances Pi uses, and never lets Pi start one.",
	managedUser: (user: string) => `Agents and terminals run as ${user} inside the instance.`,
	managedStopped: "The instance isn't running, and Pi doesn't start it here: ask whoever manages it.",
	managedFailed: "Couldn't connect to the instance.",
	badAccount: "The instance has no usable account for the user this installation's device policy names.",
	policyBroken: "The device policy for Incus can't be used, so no Incus machine works until it is fixed.",
	policyGone: "This machine was added under a device policy for Incus that is gone.",
	notEnrolled:
		"This machine was added before this installation's device policy for Incus: an owner must add it as a new machine.",
	outOfScope: "This installation's device policy doesn't allow that instance or user.",
	replaced:
		"The instance was made anew, copied over or put back to a snapshot since it was added: an owner must add it as a new machine.",
	noIdentity: "Incus doesn't say which instance this is, so Pi doesn't use it.",
};

/** The plugin's texts, by key. */
export const messages = incusPlugin.messages({ en });

/** A text's key. */
export type MessageKey = keyof typeof en;

/** Text `key` in English, for an error's own text; one that needs a value, by its key. */
export function english(key: MessageKey): string {
	const text = en[key];
	return typeof text === "string" ? text : key;
}

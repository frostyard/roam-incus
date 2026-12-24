// An instance's identity in managed mode, on the server and a worker alike: what Incus says stands under a name now,
// against what an owner enrolled. A name alone is no identity: an instance deleted and made again keeps it. Incus gives
// each one a UUID, and a generation that changes when it goes back in time (a snapshot restored). A rebuild and an
// imported backup keep both: `README.md`, "What the pin can't see".
// These are checks before a use, no lease: `README.md`, "The gap between check and use".

import { checkValue, int, nul, obj, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { InstanceType } from "./contract.ts";
import { IncusError, incus, instancePath, isWindows, jsonOf, RUNNING } from "./incus.ts";
import { english, type MessageKey, messages } from "./messages.ts";
import { type ManagedTarget, type Pin, type Place, Refusal } from "./own.ts";

/** The identity of the instance at `place`, for its enrollment; an `IncusError` without one. */
export async function pinOf(place: Place, signal?: AbortSignal): Promise<Pin> {
	return (await seenAt(place, signal)).pin;
}

/** Returns once the instance at `target`'s place is the enrolled one; an `IncusError` otherwise. */
export async function checkPin(target: ManagedTarget, signal?: AbortSignal): Promise<void> {
	await enrolledAt(target, signal);
}

/** Returns once the instance is the enrolled one and takes commands now; an `IncusError` otherwise. It starts nothing. */
export async function checkReady(target: ManagedTarget, signal: AbortSignal): Promise<void> {
	const { status_code, pin, state } = await enrolledAt(target, signal);
	if (status_code !== RUNNING) throw said("managedStopped");
	if (pin.type === "virtual-machine" && state.processes < 0) throw said("noAgent");
	if (isWindows(state)) throw said("windows");
}

/** Why `error` ends the use of an instance for good, or `undefined` for a failure that may pass. */
export function refusalOf(error: unknown): Refusal | undefined {
	const key = error instanceof IncusError ? error.says.key : undefined;
	return checkValue(Refusal, key) === undefined ? (key as Refusal) : undefined; // `checkValue` just said so.
}

/** `error` in this plugin's words alone: Incus's own may name what an agent or an Editor has no business knowing. */
export function inOwnWords(error: unknown): IncusError {
	const key = error instanceof IncusError ? (error.says.key as MessageKey) : "managedFailed"; // Made by `messages`.
	switch (key) {
		case "stopped":
			return said("managedStopped");
		case "connectFailed":
			return said("managedFailed");
		default:
			return said(key);
	}
}

/** The error that says message `key`, its text the same in English (agents read it). */
export function said(key: MessageKey): IncusError {
	return new IncusError(messages.message(key), `incus: ${english(key)}`);
}

/** What stands at `target`'s place, once it is the enrolled instance. */
async function enrolledAt({ place, pin }: ManagedTarget, signal?: AbortSignal): Promise<Seen> {
	const seen = await seenAt(place, signal);
	if (!samePin(seen.pin, pin)) throw said("replaced");
	return seen;
}

/** Whether two pins name one incarnation. */
export function samePin(a: Pin, b: Pin): boolean {
	return a.type === b.type && a.uuid === b.uuid && a.generation === b.generation;
}

/** What Incus answers of an instance: a trust boundary, only the fields read here (the rest is dropped unread). */
const Answer = obj(
	{
		type: InstanceType,
		status_code: int(),
		config: obj({ "volatile.uuid": opt(str()), "volatile.uuid.generation": opt(str()) }, { open: true }),
		state: obj(
			{ processes: int(), os_info: opt(union([obj({ os: str() }, { open: true }), nul()])) },
			{ open: true },
		),
	},
	{ open: true },
);

/** An instance as it stands now: its identity, and whether it runs. */
type Seen = Pick<Static<typeof Answer>, "status_code" | "state"> & { readonly pin: Pin };

/** The instance that stands at `place` now, asked of Incus, never of the guest. */
async function seenAt(place: Place, signal?: AbortSignal): Promise<Seen> {
	try {
		const answer = jsonOf(await incus(["query", instancePath(place)], { signal }));
		if (checkValue(Answer, answer) !== undefined) throw said("managedFailed");
		const { type, status_code, config, state } = answer as Static<typeof Answer>; // `checkValue` just said so.
		const { "volatile.uuid": uuid = "", "volatile.uuid.generation": generation = "" } = config;
		if (!UUID.test(uuid) || !UUID.test(generation)) throw said("noIdentity");
		return { pin: { type, uuid, generation }, status_code, state };
	} catch (error) {
		throw inOwnWords(error);
	}
}

/** A UUID as Incus writes one. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

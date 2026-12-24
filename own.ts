// The names the plugin's own facets share: not its public API (`contract.ts`).

import {
	arr,
	bool,
	lit,
	method,
	nul,
	obj,
	oneOf,
	Server,
	type Static,
	str,
	union,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { IncusInstanceId, InstanceAddress, InstanceType } from "./contract.ts";
import { incusPlugin } from "./plugin.ts";

/** Where an instance is, without who works in it. */
export const Place = obj({ remote: str(), project: str(), instance: str() });

/** Where an instance is (see `Place`). */
export type Place = Static<typeof Place>;

/** One incarnation of an instance as Incus knows it (`managed.ts`): what an owner enrolled in managed mode. */
export const Pin = obj({ type: InstanceType, uuid: str(), generation: str() });

/** One incarnation of an instance (see `Pin`). */
export type Pin = Static<typeof Pin>;

/** What a connection in personal mode needs: no secret, since the `incus` client brings the server user's own access. */
export const PersonalTarget = obj({ kind: lit("personal"), address: InstanceAddress, autoStart: bool() });

/** What a connection in personal mode needs (see `PersonalTarget`). */
export type PersonalTarget = Static<typeof PersonalTarget>;

/** What a connection in managed mode needs: always a user, always a pin, and no word of starting anything. */
export const ManagedTarget = obj({ kind: lit("managed"), place: Place, user: str({ min: 1 }), pin: Pin });

/** What a connection in managed mode needs (see `ManagedTarget`). */
export type ManagedTarget = Static<typeof ManagedTarget>;

/** What a connection needs. */
export type IncusTarget = PersonalTarget | ManagedTarget;

/** Why an instance isn't used, for good: each is the key of its text (`messages.ts`). */
export const Refusal = oneOf(
	"policyBroken",
	"policyGone",
	"notEnrolled",
	"outOfScope",
	"replaced",
	"noInstance",
	"noIdentity",
);

/** Why an instance isn't used (see `Refusal`). */
export type Refusal = Static<typeof Refusal>;

/** The answer that an instance isn't used: a connection made before ends. */
export const Refused = obj({ kind: lit("refused"), why: Refusal });

/** The answer that an instance isn't used (see `Refused`). */
export type Refused = Static<typeof Refused>;

/** A session's worker's way to an instance: admitted for the session's agent while it has Work there. */
export const IncusTargets = incusPlugin.remote("targets", {
	version: 1,
	params: { workspace: WorkspaceId, machine: IncusInstanceId },
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { target: method(undefined, union([PersonalTarget, ManagedTarget, Refused])) },
});

/** An instance the picker offers. */
export const FoundInstance = obj({ remote: str(), project: str(), instance: str(), type: InstanceType, status: str() });

/** An instance the picker offers (see `FoundInstance`). */
export type FoundInstance = Static<typeof FoundInstance>;

/**
 * What the picker offers: the instances an owner may choose, the remotes that didn't answer, and in managed mode the one
 * user agents work as (`null` in personal mode).
 */
export const Offered = obj({
	found: arr(FoundInstance),
	unreachable: arr(str()),
	managed: union([obj({ user: str() }), nul()]),
});

/** What the picker offers (see `Offered`). */
export type Offered = Static<typeof Offered>;

/** The instances an owner may choose, for the picker. */
export const IncusInstances = incusPlugin.remote("instances", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: { list: method(undefined, Offered) },
});

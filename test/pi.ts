// A Pi for managed mode's tests: Roam's real server with the plugin, a device policy folder of the case's own read by
// the real config reader, and a guest behind its `incus` (`guest.ts`).

import { mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type PiRoamPrincipal,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, type TestServer, testServer, within } from "@earendil-works/pi-roam/v1/testing";
import { IncusInstance, type IncusInstanceId, type InstanceInput } from "../contract.ts";
import { IncusPolicy, type Mode } from "../policy.ts";
import { ALLOWED, type Guest, guest, PLACE, USER } from "./guest.ts";

/** The plugin as a Pi loads it: its folder. */
export const PLUGIN = fileURLToPath(new URL("../", import.meta.url));

/** The policy's file, in the device policy's folder and the Pi's own alike. */
export const FILE = "bjk.incus.json";

/** A good policy. */
export const POLICY = JSON.stringify({ managed: ALLOWED });

/** What an owner sends to enroll the guest. */
export const INPUT: InstanceInput = { address: { ...PLACE, user: USER }, autoStart: false };

/** A person as a principal. */
export type Person = Extract<PiRoamPrincipal, { kind: "person" }>;

/** A Pi under a test. */
export type Pi = {
	readonly server: TestServer;
	readonly guest: Guest;
	/** The device policy's folder (`/etc/pi`). */
	readonly admin: string;
	/** The Pi's own workspace, the root. */
	readonly root: WorkspaceId;
	readonly owner: Person;
	/** The mode now. */
	mode(): Mode;
	/** Writes the device policy's file whole (`undefined`: removes it); resolves as `turns` does. */
	policy(text: string | undefined, kind: Mode["kind"], project?: string): Promise<void>;
	/** Resolves once the mode's kind is `kind`, a managed one's for `project` (the guest's by default). */
	turns(kind: Mode["kind"], project?: string): Promise<void>;
	/** Makes a machine as `by` would, in `workspace` (the root by default). */
	make(by: Person | "server", input?: InstanceInput, workspace?: WorkspaceId): Promise<IncusInstanceId>;
};

/**
 * Starts a Pi whose device policy's file says `policy` (none: `undefined`), over `behind`, or a stand-in guest of its
 * own; `dataDir`: a stopped one's.
 */
export async function pi(t: TestContext, policy: string | undefined, behind?: Guest, dataDir?: string): Promise<Pi> {
	const admin = await mkdtemp(join(tmpdir(), "bjk-incus-admin-"));
	t.after(() => rm(admin, { recursive: true, force: true }));
	if (policy !== undefined) await writeFile(join(admin, FILE), policy);
	const own = behind ?? (await guest());
	if (behind === undefined) t.after(() => own.close());
	const data = dataDir === undefined ? {} : { dataDir };
	const server = await testServer(
		{ plugins: [TEST_MODEL_PROVIDER, PLUGIN], admin: { folder: admin }, ...data },
		context,
	);
	t.after(() => server.close(context));
	const held = await server.host.get(IncusPolicy, {}, context);
	const root = await server.host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const turns = async (kind: Mode["kind"], project = ALLOWED.project) => {
		const is = (mode: Mode) => mode.kind === kind && (mode.kind !== "managed" || mode.allowed.project === project);
		await until(held.mode, is, within(`the mode ${kind}`, context));
	};
	return {
		server,
		guest: own,
		admin,
		root,
		owner: await owner(server, context),
		mode: () => held.mode.value,
		turns,
		policy: async (text, kind, project) => {
			const file = join(admin, FILE);
			if (text === undefined) await rm(file);
			else {
				// As an operator's tools replace a file: whole, by a rename.
				await writeFile(`${file}.new`, text);
				await rename(`${file}.new`, file);
			}
			await turns(kind, project);
		},
		make: (by, input = INPUT, workspace = root) =>
			server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const source =
					by === "server"
						? ({ kind: "plugin", plugin: "test.maker" as never } as const)
						: ({ kind: "person", person: by.person } as const);
				const made = await makeThing(things, IncusInstance, { workspace, name: "dev", input, by: source }, ctx);
				return made.thing;
			}, context),
	};
}

/** Resolves once `done` answers true: what follows a change a moment later, with nothing to watch. */
export async function eventually(what: string, done: () => Promise<boolean>, ms = 5_000): Promise<void> {
	const deadline = Date.now() + ms;
	while (!(await done())) {
		if (Date.now() > deadline) throw new Error(`not in time: ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

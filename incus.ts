// The `incus` client as the server and a worker run it: one command, what Incus says of an instance, starting it.
// It runs as the server's user, so remotes, certificates and socket access are that user's own.

import { execFile } from "node:child_process";
import { checkValue, int, type MessageData, nul, obj, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { InstanceType } from "./contract.ts";
import { messages } from "./messages.ts";
import type { Place } from "./own.ts";

/** A failure of Incus or of the instance: words for people, and Incus's own as its text. */
export class IncusError extends Error {
	readonly says: MessageData;

	constructor(says: MessageData, text: string) {
		super(text);
		this.says = says;
	}
}

/** How one `incus` command runs. */
export type IncusRun = { readonly signal?: AbortSignal; readonly stdin?: Uint8Array; readonly timeoutMs?: number };

/** Runs `incus` with `args`; its stdout, or an `IncusError`. It settles only once the client is gone. */
export function incus(args: readonly string[], { signal, stdin, timeoutMs = 60_000 }: IncusRun = {}): Promise<string> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new IncusError(messages.message("connectFailed"), "incus: stopped"));
		// SIGKILL: `incus exec` passes any gentler signal on to the command inside and stays itself.
		const child = execFile(
			"incus",
			args,
			{ encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: "SIGKILL" },
			(error, stdout, stderr) => {
				signal?.removeEventListener("abort", stop);
				if (error === null) return resolve(stdout);
				const text = stderr.trim() === "" ? error.message : stderr.trim();
				reject(new IncusError(messages.message(sayingOf(error.code, text)), text));
			},
		);
		const stop = () => void child.kill("SIGKILL");
		signal?.addEventListener("abort", stop, { once: true });
		// A client that ended early closes its input: its exit says why.
		child.stdin?.on("error", () => {});
		child.stdin?.end(stdin ?? new Uint8Array());
	});
}

/** The message key for a client that failed with `code` and `text`. */
function sayingOf(code: string | number | null | undefined, text: string) {
	if (code === "ENOENT") return "noIncus";
	if (/Instance not found/i.test(text)) return "noInstance";
	if (/Instance is not running/i.test(text)) return "stopped";
	if (/agent isn't currently running/i.test(text)) return "noAgent";
	return "connectFailed";
}

/** What Incus says of an instance: a trust boundary, only the fields read here (its answer has many more). */
const InstanceFacts = obj(
	{
		type: InstanceType,
		status_code: int(),
		state: obj(
			{
				/** -1 on a virtual machine whose agent doesn't answer. */
				processes: int(),
				/** The guest's system, as the agent told it. */
				os_info: union([obj({ os: str() }, { open: true }), nul()]),
			},
			{ open: true },
		),
	},
	{ open: true },
);

/** What Incus says of an instance (see `InstanceFacts`). */
export type InstanceFacts = Static<typeof InstanceFacts>;

/** The instance at `place` as Incus has it now. */
export async function instanceAt(place: Place, signal?: AbortSignal): Promise<InstanceFacts> {
	const facts = jsonOf(await incus(["query", instancePath(place)], { signal }));
	const wrong = checkValue(InstanceFacts, facts);
	if (wrong !== undefined)
		throw new IncusError(messages.message("connectFailed"), `incus: unexpected answer ${wrong}`);
	return facts as InstanceFacts; // `checkValue` just said so.
}

/** The API path of the instance at `place` with its state, as `incus query` takes one. */
export function instancePath({ remote, project, instance }: Place): string {
	return `${remote}:/1.0/instances/${encodeURIComponent(instance)}?recursion=1&project=${encodeURIComponent(project)}`;
}

/** `text` as JSON, or an `IncusError`: the parser's own error quotes the text, which holds instances' configuration. */
export function jsonOf(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new IncusError(messages.message("connectFailed"), "incus: the answer is no JSON");
	}
}

/** Incus's status codes for a running and a stopped instance. */
export const RUNNING = 103;
const STOPPED = 102;

/** How long a started instance may take until commands run in it: a virtual machine boots its system first. */
const READY_MS = 120_000;

/** How often a starting instance is asked again. */
const ASK_AGAIN_MS = 1_000;

/**
 * Waits until commands can run in the instance at `address`, starting it first when it is stopped and `autoStart` is
 * on. The one place where the two types differ: a container takes commands once it runs, a virtual machine once the
 * agent inside it answers.
 */
export async function untilReady(address: Place, autoStart: boolean, signal: AbortSignal): Promise<void> {
	const deadline = Date.now() + READY_MS;
	let started = false;
	for (;;) {
		const { type, status_code, state } = await instanceAt(address, signal);
		if (status_code === STOPPED && !started) {
			if (!autoStart) throw new IncusError(messages.message("stopped"), "incus: the instance is stopped");
			started = true;
			// The server and a worker may start it at once: the later one is refused, and both wait on the same instance.
			await incus(["start", named(address), "--project", address.project], { signal }).catch(async (error) => {
				if ((await instanceAt(address, signal)).status_code === STOPPED) throw error;
			});
			continue;
		}
		if (status_code === RUNNING && (type === "container" || state.processes >= 0)) {
			if (isWindows(state)) throw new IncusError(messages.message("windows"), `incus: a ${state.os_info?.os} guest`);
			return;
		}
		if (Date.now() > deadline) {
			const why = status_code === RUNNING ? "noAgent" : "stopped";
			throw new IncusError(messages.message(why), `incus: not ready after ${READY_MS / 1000} s`);
		}
		await pause(ASK_AGAIN_MS, signal);
	}
}

/** Whether the guest's system, as its agent told it, is Windows. */
export function isWindows({ os_info }: { readonly os_info?: { readonly os: string } | null }): boolean {
	return /windows/i.test(os_info?.os ?? "");
}

/** `<remote>:<instance>`, as the client takes an instance. */
export function named({ remote, instance }: Place): string {
	return `${remote}:${instance}`;
}

/** Waits `ms`, or rejects once `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const stop = () => {
			clearTimeout(timer);
			reject(new IncusError(messages.message("connectFailed"), "incus: stopped"));
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", stop);
			resolve();
		}, ms);
		signal.addEventListener("abort", stop, { once: true });
	});
}

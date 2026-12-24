// The Incus connector against a real instance: what the stand-in client can't show. It runs only when told which
// instance it may use, one it may stop, restart and add a user to (a throwaway one; Debian or alike):
//   INCUS_TEST_INSTANCE=local:default/<name> npm test
// The cases share the instance and run in order: the first finds it stopped and lets Pi start it.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { describe, it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import type { MachineHost } from "@earendil-works/pi-roam/v1/server/environments";
import {
	builtInPlugin,
	ids,
	machineConnectorCases,
	owner,
	TEST_MODEL_PROVIDER,
	testHarness,
	testServer,
} from "@earendil-works/pi-roam/v1/testing";
import { withChordHost } from "@earendil-works/pi-roam/v1/worker";
import { MachineEnvs } from "@earendil-works/pi-roam/v1/worker/environments";
import { incusConnector } from "../connector.ts";
import { IncusInstance } from "../contract.ts";
import { instanceAt } from "../incus.ts";
import { IncusInstances } from "../own.ts";
import { PERSONAL } from "../policy.ts";
import { standInStore } from "./stand-in-store.ts";

const MACHINE = ids.thing("real", IncusInstance);
const PLUGIN = fileURLToPath(new URL("../", import.meta.url));
const NAMED = /^([^:]+):([^/]+)\/(.+)$/.exec(process.env.INCUS_TEST_INSTANCE ?? "");

if (NAMED === null) it.skip("INCUS_TEST_INSTANCE names no instance");
else {
	const [, remote = "", project = "", instance = ""] = NAMED;

	/** Runs `incus <verb>` on the instance. */
	const client = (verb: string, ...args: string[]): string =>
		execFileSync("incus", [verb, `${remote}:${instance}`, "--project", project, ...args], { encoding: "utf8" });

	/** The instance's connector, as `user` (none: root). */
	const under = (user?: string, autoStart = true) => {
		const address = { remote, project, instance, ...(user === undefined ? {} : { user }) };
		const { stores, problem } = standInStore({ address, autoStart });
		return { connector: incusConnector(stores, () => PERSONAL), machine: MACHINE, problem };
	};

	/** A connected host, closed after the case. */
	const connected = async (t: TestContext, user?: string): Promise<MachineHost> => {
		const connection = await under(user).connector.connect(MACHINE, context);
		t.after(() => connection.close());
		return connection.host;
	};

	/** `command`'s output on `host`, which must succeed. */
	const output = async (host: MachineHost, command: readonly string[], cwd: string = host.home): Promise<string> => {
		const text: string[] = [];
		const ran = await host.env.exec(command, { cwd, onOutput: (part) => void text.push(part) }, context);
		assert.ok(ran.ok, "the command ran");
		assert.equal(ran.value.exitCode, 0, text.join(""));
		return text.join("").trim();
	};

	/** The connections' daemons running in the instance. */
	const daemons = (): number =>
		Number(client("exec", "-T", "--", "sh", "-c", "ps -eo args | grep -c '^[^ ]*/pi-env-[0-9a-f]* serve' || true"));

	/** Checks that commands on `host` have `dev`'s groups as a sign-in would, use them, and hold none of root's power. */
	const hasGroups = async (host: MachineHost): Promise<void> => {
		assert.equal(await output(host, ["id", "-Gn"]), "dev audio");
		client("exec", "-T", "--", "sh", "-c", "echo heard > /srv/audio; chgrp audio /srv/audio; chmod 640 /srv/audio");
		assert.equal(await output(host, ["cat", "/srv/audio"]), "heard");
		assert.match(await output(host, ["grep", "CapEff", "/proc/self/status"]), /\t0+$/);
		assert.equal(await output(host, ["sh", "-c", "cat /etc/shadow 2>/dev/null || echo refused"]), "refused");
	};

	describe(`${instance}: a stopped instance`, () => {
		it("is refused while Pi may not start it, then started and connected", async (t) => {
			const { status_code } = await instanceAt({ remote, project, instance });
			if (status_code !== 102) client("stop", "--force");
			const kept = under(undefined, false);
			await assert.rejects(kept.connector.connect(MACHINE, context));
			assert.equal(kept.problem(), "stopped");
			const before = Date.now();
			const host = await connected(t);
			t.diagnostic(`started and connected in ${Date.now() - before} ms`);
			assert.equal(await output(host, ["id", "-un"]), "root");
			assert.notEqual(await output(host, ["cat", "/etc/hostname"]), "");
			await output(host, ["sh", "-c", "id dev 2>/dev/null || useradd -m -u 1234 -s /bin/bash -G audio dev"]);
		});
	});

	machineConnectorCases(`${instance} as root`, async () => under());
	machineConnectorCases(`${instance} as a user`, async () => under("dev"));

	describe(`${instance}: a real connection`, () => {
		it("runs as the chosen user, in their home", async (t) => {
			const host = await connected(t, "dev");
			assert.equal(host.home, "/home/dev");
			assert.equal(await output(host, ["sh", "-c", "id -u; echo $HOME $USER"]), "1234\n/home/dev dev");
			assert.ok((await host.env.writeFile("/home/dev/mine.txt", "x", context)).ok);
			assert.equal(await output(host, ["stat", "-c", "%U:%G", "mine.txt"]), "dev:dev");
		});

		it("has all of the user's groups and none of root's power", async (t) => {
			const host = await connected(t, "dev");
			await hasGroups(host);
		});

		it("has them through su too, where setpriv can't take them on", async (t) => {
			const stub = "/usr/local/bin/setpriv";
			client("exec", "-T", "--", "sh", "-c", `printf '#!/bin/sh\\nexit 1\\n' > ${stub}; chmod 755 ${stub}`);
			t.after(() => client("exec", "-T", "--", "rm", stub));
			const connection = await under("dev").connector.connect(MACHINE, context);
			try {
				await hasGroups(connection.host);
				assert.match(await output(connection.host, ["ps", "-eo", "args"]), /^su -s \/bin\/sh /m);
				assert.equal(await output(connection.host, ["sh", "-c", "echo $HOME $USER"]), "/home/dev dev");
			} finally {
				connection.close();
			}
			for (let left = 20; daemons() > 0; left--) {
				assert.ok(left > 0, `${daemons()} daemons still run`);
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
		});

		it("refuses a user the instance doesn't have, saying so", async () => {
			const nobody = under("no-such-user");
			await assert.rejects(nobody.connector.connect(MACHINE, context));
			assert.equal(nobody.problem(), "noUser");
		});

		it("carries 8 MiB of random bytes unchanged", async (t) => {
			const host = await connected(t);
			const bytes = randomBytes(8 * 1024 * 1024);
			const before = Date.now();
			assert.ok((await host.env.writeFile("/root/random", bytes, context)).ok);
			const read = await host.env.readBinaryFile("/root/random", context);
			t.diagnostic(`8 MiB there and back in ${Date.now() - before} ms`);
			assert.ok(read.ok && Buffer.from(read.value).equals(bytes));
			const sum = createHash("sha256").update(bytes).digest("hex");
			assert.equal((await output(host, ["sha256sum", "/root/random"])).split(" ")[0], sum);
		});

		it("sends requests from inside the instance", async (t) => {
			const host = await connected(t);
			const serve =
				'use IO::Socket::INET; my $s = IO::Socket::INET->new(LocalAddr => "127.0.0.1", LocalPort => 8099, Listen => 1, ReuseAddr => 1) or die; my $c = $s->accept; while (<$c>) { last if /^\\r?$/ } print $c "HTTP/1.1 200 OK\\r\\nContent-Length: 6\\r\\nConnection: close\\r\\n\\r\\ninside";';
			await output(host, ["sh", "-c", `perl -e '${serve}' >/dev/null 2>&1 & sleep 0.5`]);
			assert.equal(await (await host.fetch("http://127.0.0.1:8099/")).text(), "inside");
		});

		it("keeps a terminal's program running past its connection", async () => {
			const first = await under().connector.connect(MACHINE, context);
			const scope = `test-${process.pid}`;
			const seen: string[] = [];
			const terminal = await first.host.terminals!.open({
				cwd: "/root",
				argv: ["sh", "-c", "echo started; sleep 300"],
				cols: 80,
				rows: 24,
				keep: { scope },
				onData: (bytes) => void seen.push(Buffer.from(bytes).toString()),
			});
			first.close();
			const second = await under().connector.connect(MACHINE, context);
			try {
				const kept = await second.host.terminals!.list(scope);
				assert.deepEqual(
					kept.map(({ id, exitCode }) => ({ id, exitCode })),
					[{ id: terminal.kept, exitCode: null }],
				);
				await second.host.terminals!.close(scope, kept[0]!.id);
			} finally {
				second.close();
			}
		});

		it("leaves no daemon behind once closed", async () => {
			const connection = await under().connector.connect(MACHINE, context);
			assert.ok(daemons() > 0, "one runs while connected");
			connection.close();
			for (let left = 20; daemons() > 0; left--) {
				assert.ok(left > 0, `${daemons()} daemons still run`);
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
		});

		it("lets two first connections at once both work", async (t) => {
			client("exec", "-T", "--", "sh", "-c", "rm -rf /root/.local/share/pi/tools");
			const hosts = await Promise.all([connected(t), connected(t)]);
			for (const host of hosts) assert.equal(await output(host, ["echo", "ok"]), "ok");
		});

		it("works again on the same host after the instance restarted", async (t) => {
			const host = await connected(t);
			client("restart", "--force");
			const before = Date.now();
			// What was under way when it went may fail; the next request starts the connection anew.
			await host.env.exec(["true"], { cwd: "/" }, context);
			assert.equal(await output(host, ["echo", "back"]), "back");
			t.diagnostic(`back in ${Date.now() - before} ms`);
		});
	});

	it(`${instance}: a Pi Roam server lists it, and a session's agents work in it`, async (t) => {
		const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, PLUGIN] }, context);
		t.after(() => server.close(context));
		const { person, name } = await owner(server, context);
		const principal = { kind: "person", person, name } as const;
		const session = await testHarness(server, { plugins: [PLUGIN, builtInPlugin("environments")] }, context);
		t.after(() => session.close(context));
		const { workspace } = session;

		// The owner's picker finds it; the make takes what it found.
		const { found } = await server.host.root(async (ctx) => (await ctx.get(IncusInstances, {})).list(ctx), context, {
			principal,
		});
		const listed = found.find((one) => one.remote === remote && one.project === project && one.instance === instance);
		assert.ok(listed, "the picker lists it");
		const address = { remote: listed.remote, project: listed.project, instance: listed.instance };
		const machine = await server.host.root(async (ctx) => {
			const input = { address, autoStart: true };
			const by = { kind: "person", person } as const;
			const things = await ctx.get(Things, {});
			return (await makeThing(things, IncusInstance, { workspace, name: instance, input, by }, ctx)).thing;
		}, context);

		// The agents' tools: the worker's own connection, its target from the server.
		await session.held(machine, (held) => held.granted.has("work"), context);
		const entries = await session.host.registry(MachineEnvs, context);
		const entry = (await until(entries, (now) => now.has(IncusInstance.name), context)).get(IncusInstance.name)!;
		const asAgent = async (folder: string): Promise<string> => {
			const text: string[] = [];
			const location = { machine, folder: ids.folder(folder) };
			const env = await entry.env(machine, workspace, location, withChordHost(session.host, context));
			const ran = await env.exec(
				["sh", "-c", "id -un; id -Gn; pwd"],
				{ onOutput: (part) => void text.push(part) },
				context,
			);
			assert.ok(ran.ok && ran.value.exitCode === 0, text.join(""));
			return text.join("");
		};
		assert.equal(await asAgent("/root"), "root\nroot\n/root\n");

		// Another user, set in Settings: the agents' next command runs as them.
		await server.host.root(
			async (ctx) => {
				const ref = await ctx.get(IncusInstance.contract, { workspace, thing: machine });
				await ref.setAddress!({ address: { ...address, user: "dev" } }, ctx);
			},
			context,
			{ principal },
		);
		assert.equal(await asAgent("/home/dev"), "dev\ndev audio\n/home/dev\n");
	});
}

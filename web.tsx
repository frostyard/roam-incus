// The plugin on the page: the instance's look, its make form (a picker over what Incus has) and its Settings part.

import { Button, CodeSnippet, Collapsible, CopyButton, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	ComputerIcon,
	ErrorLine,
	InputRow,
	type MakeProps,
	PickRow,
	RowList,
	SwitchRow,
	type ThingSettingsProps,
	thingPage,
	useAction,
	useHeld,
	useMakeState,
	useMessages,
	useMessageText,
	useWatch,
} from "@earendil-works/pi-roam/v1/web";
import { MachineSettingsExtras } from "@earendil-works/pi-roam/v1/web/environments";
import { useEffect, useEffectEvent, useState } from "react";
import { IncusInstance, type InstanceInput, USER_NAME } from "./contract.ts";
import { messages } from "./messages.ts";
import { type FoundInstance, IncusInstances } from "./own.ts";

export default defineFacet((_host, self) => {
	thingPage(self, IncusInstance, {
		title: messages.message("instance"),
		icon: ComputerIcon,
		views: [],
		configuration: true,
		make: { component: InstanceMake },
		settings: { component: InstanceSettings },
	});
	self.contribute(Translations, messages.translations);
});

/**
 * The make form: an instance out of what Incus has, the user inside, and whether Pi starts it; under a device policy the
 * instance alone.
 */
export function InstanceMake({ onState }: MakeProps<InstanceInput>) {
	const { t } = useMessages(messages);
	const { found, unreachable, managed, error } = useFound();
	const [picked, setPicked] = useState<FoundInstance | undefined>(undefined);
	const [user, setUser] = useState("");
	const [autoStart, setAutoStart] = useState(true);
	// An empty list is no "nothing there" while a remote didn't answer: its own line says that.
	const none = found?.length === 0 && unreachable.length === 0;
	const prompt = error ?? t(found === undefined ? "looking" : none ? "noneFound" : "pickFirst");
	useMakeState(onState, () => {
		if (picked === undefined) return { kind: "missing", line: prompt };
		const { remote, project, instance } = picked;
		if (managed) {
			const address = { remote, project, instance, user: managed.user };
			return { kind: "ready", input: { address, autoStart: false }, name: instance };
		}
		const inside = userOf(user);
		if (inside === undefined) return { kind: "missing", line: t("badUser"), name: instance };
		return { kind: "ready", input: { address: { remote, project, instance, ...inside }, autoStart }, name: instance };
	}, [picked, managed, user, autoStart, prompt, t]);
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<PickRow
					label={t("pick")}
					onPick={(key) => setPicked(found?.find((one) => keyOf(one) === key))}
					options={(found ?? []).map((one) => ({
						value: keyOf(one),
						label: t(
							"option",
							one.instance,
							t(one.type === "container" ? "container" : "virtualMachine"),
							`${one.remote}/${one.project}`,
						),
					}))}
					// Why there is nothing to pick is the frame's line, too long for the row.
					placeholder={error === undefined ? prompt : ""}
					value={picked === undefined ? "" : keyOf(picked)}
				/>
				{managed ? null : (
					<>
						<InputRow
							description={t("userHint")}
							label={t("user")}
							onChange={setUser}
							placeholder="root"
							value={user}
						/>
						<SwitchRow
							checked={autoStart}
							description={t("autoStartHint")}
							label={t("autoStart")}
							onChange={setAutoStart}
						/>
					</>
				)}
			</RowList>
			{managed ? (
				<Text>
					{t("managedUser", managed.user)} {t("locked")}
				</Text>
			) : null}
			{unreachable.length === 0 ? null : <Text>{t("unreachable", unreachable.join(", "))}</Text>}
		</Stack>
	);
}

/**
 * The Settings part, for Edit: how the machine is, the user inside, and whether Pi starts it; under a device policy
 * nothing to change.
 */
export function InstanceSettings({ workspace, thing, readOnly, held }: ThingSettingsProps<typeof IncusInstance>) {
	const { t } = useMessages(messages);
	const text = useMessageText();
	const edit = held.can.edit;
	const status = useWatch(edit?.status);
	const address = useWatch(edit?.address);
	const autoStart = useWatch(edit?.autoStart);
	const problem = useWatch(edit?.problem);
	const locked = useWatch(edit?.locked);
	const action = useAction(edit);
	const [typed, setTyped] = useState<string | undefined>(undefined);
	const extras = <MachineSettingsExtras machine={thing} readOnly={readOnly} workspace={workspace} />;
	if (edit === undefined || address === undefined || autoStart === undefined || locked === undefined) return extras;
	const { user: _user, ...where } = address;
	const inside = userOf(typed ?? address.user ?? "");
	const failed = status === "ready" ? undefined : problem;
	const save = () => {
		if (inside === undefined) return;
		action.run(async (ctx) => {
			await edit.setAddress({ address: { ...where, ...inside } }, ctx);
			setTyped(undefined);
		});
	};
	return (
		<>
			<Stack align="stretch" gap="small">
				<Text>
					{address.remote}:{address.project}/{address.instance}
				</Text>
				<Text>
					{t("status")}: {status === "ready" ? t("ready") : t("unavailable")}
					{failed ? ` · ${text(failed.message)}` : ""}
				</Text>
				{failed ? <Details details={failed.details} /> : null}
				{locked ? (
					<Text>
						{address.user === undefined ? "" : `${t("managedUser", address.user)} `}
						{t("locked")}
					</Text>
				) : (
					<RowList>
						<SwitchRow
							checked={autoStart}
							description={t("autoStartHint")}
							disabled={action.pending}
							label={t("autoStart")}
							onChange={readOnly ? undefined : (on) => action.run((ctx) => edit.setAutoStart({ on }, ctx))}
						/>
						{readOnly ? null : (
							<InputRow
								description={t("userHint")}
								label={t("user")}
								onChange={setTyped}
								onSubmit={save}
								placeholder="root"
								value={typed ?? address.user ?? ""}
							/>
						)}
					</RowList>
				)}
				{typed === undefined || locked ? null : (
					<Button disabled={inside === undefined} onClick={save} pending={action.pending}>
						{t("save")}
					</Button>
				)}
				<ErrorLine text={inside === undefined ? t("badUser") : action.error} />
			</Stack>
			{extras}
		</>
	);
}

/** Incus's own words about a failure, behind Details, with a copy button: never the main message. */
function Details({ details }: { readonly details: string }) {
	const { t } = useMessages(messages);
	if (details === "") return null;
	return (
		<Collapsible.Root>
			<Collapsible.Trigger>{t("details")}</Collapsible.Trigger>
			<Collapsible.Panel>
				<Stack align="start" gap="xxSmall">
					<CodeSnippet>{details}</CodeSnippet>
					<CopyButton aria-label={t("details")} copiedLabel={t("copied")} value={details} />
				</Stack>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** What Incus has, asked once per hold (owners only: anyone else is told why there is nothing to pick). */
function useFound() {
	const hold = useHeld(IncusInstances, {}, NO_READ);
	const instances = hold.kind === "ready" ? hold.held.plain : undefined;
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const { t } = useMessages(messages);
	const [answer, setAnswer] = useState<Answer | undefined>(undefined);
	const list = useEffectEvent((from: NonNullable<typeof instances>) => action.overlap((ctx) => from.list(ctx)));
	useEffect(() => {
		if (instances === undefined) return;
		let shown = true;
		void list(instances).then((listed) => {
			if (shown && listed.kind === "done") setAnswer(listed.value);
		});
		return () => {
			shown = false;
		};
	}, [instances]);
	const refused = hold.kind === "unavailable" ? t("ownerOnly") : hold.kind === "failed" ? hold.error : undefined;
	return {
		found: answer?.found,
		unreachable: answer?.unreachable ?? [],
		managed: answer?.managed,
		error: refused ?? action.error,
	};
}

/** What the picker was told. */
type Answer = {
	readonly found: readonly FoundInstance[];
	readonly unreachable: readonly string[];
	readonly managed: { readonly user: string } | null;
};

/** The list is asked for, not read. */
const NO_READ = [] as const;

/** The address's user as typed (empty: root, so none is kept); `undefined`: no user name. */
function userOf(typed: string): { readonly user?: string } | undefined {
	const user = typed.trim();
	if (user === "") return {};
	return new RegExp(USER_NAME).test(user) ? { user } : undefined;
}

/** One text per instance: names have no `:` or `/`. */
function keyOf({ remote, project, instance }: FoundInstance): string {
	return `${remote}:${project}/${instance}`;
}

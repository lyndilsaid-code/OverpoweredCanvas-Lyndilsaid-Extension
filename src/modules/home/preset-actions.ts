/**
 * What presets do in the workspace: open one (all tabs close, its files open in order), make one
 * from the open tabs, add a note to one; and the pickers that choose a preset or a file.
 */
import { FuzzySuggestModal, Notice, TFile, TFolder, type App, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { TextPromptModal } from "../../ui/text-prompt";
import { ConfirmModal } from "../reader/library";
import { SIDECAR_SUFFIX } from "../reader/highlights";
import { addNode, allPresets, editNode, expandEntries, newId, type Preset } from "./presets";
import type { HomeSettings } from "./settings";

type Ctx = ModuleContext<HomeSettings>;

/** Files a person sees (no hidden files, no reader side files). */
export function visibleFile(f: TFile): boolean {
	return !f.path.split("/").some((part) => part.startsWith(".")) && !f.path.endsWith(SIDECAR_SUFFIX);
}

/** The files a preset opens, in order: a folder entry gives every file inside it (sub-folders too), by name. */
export function presetFiles(app: App, preset: Preset): TFile[] {
	const filesIn = (path: string): string[] | null => {
		const f = app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFolder)) return null;
		const out: TFile[] = [];
		const walk = (d: TFolder) => {
			const kids = [...d.children].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
			for (const c of kids) if (c instanceof TFile && visibleFile(c)) out.push(c);
			for (const c of kids) if (c instanceof TFolder && !c.name.startsWith(".")) walk(c);
		};
		walk(f);
		return out.map((x) => x.path);
	};
	return expandEntries(preset.entries, filesIn)
		.map((p) => app.vault.getAbstractFileByPath(p))
		.filter((f): f is TFile => f instanceof TFile);
}

/** The files of the open tabs, in tab order, each once. */
export function openTabFiles(app: App): string[] {
	const out: string[] = [];
	app.workspace.iterateRootLeaves((leaf) => {
		const file = (leaf.view as { file?: unknown }).file;
		if (file instanceof TFile && !out.includes(file.path)) out.push(file.path);
	});
	return out;
}

/** Opens a preset: after a confirmation (unless `ask` is false), every tab closes and its files open in order. */
export function openPreset(app: App, ctx: Ctx, preset: Preset, ask = true): void {
	const t = ctx.t;
	const files = presetFiles(app, preset);
	if (!files.length) return void new Notice(t("home.preset.nothing"));
	const go = () => void replaceTabs(app, files).catch((e) => logError("[overpowered-canvas] home: open preset", e));
	if (!ask) return go();
	new ConfirmModal(app, t("home.preset.confirm", { name: preset.name, n: files.length }), { ok: t("home.preset.open"), cancel: t("common.cancel") }, go).open();
}

async function replaceTabs(app: App, files: readonly TFile[]): Promise<void> {
	const old: WorkspaceLeaf[] = [];
	app.workspace.iterateRootLeaves((leaf) => void old.push(leaf));
	// The new tabs first (each one after the last, so the order holds), then the old ones close:
	// the window is never left without a tab.
	const made: WorkspaceLeaf[] = [];
	for (const f of files) {
		const leaf = app.workspace.getLeaf("tab");
		made.push(leaf);
		await leaf.openFile(f, { active: true });
	}
	for (const leaf of old) if (!made.includes(leaf)) leaf.detach();
	const first = made[0];
	if (first) app.workspace.setActiveLeaf(first, { focus: true });
}

/** Asks a name and saves the open tabs as a new preset in the folder `into` ("" = the top). */
export function presetFromTabs(app: App, ctx: Ctx, into = ""): void {
	const t = ctx.t;
	const entries = openTabFiles(app);
	if (!entries.length) return void new Notice(t("home.preset.noTabs"));
	new TextPromptModal(app, t, { title: t("home.preset.new"), placeholder: t("home.preset.name") }, (name) => {
		const preset: Preset = { kind: "preset", id: newId(), name, entries };
		void ctx.updateSettings({ presets: addNode(ctx.settings.presets, preset, into) });
		new Notice(t("home.preset.saved", { name, n: entries.length }));
	}).open();
}

/** Adds paths at the end of a preset (those already in it are left where they are). */
export function addToPreset(ctx: Ctx, presetId: string, paths: readonly string[]): void {
	void ctx.updateSettings({
		presets: editNode(ctx.settings.presets, presetId, (n) => {
			if (n.kind === "preset") n.entries.push(...paths.filter((p) => !n.entries.includes(p)));
		}),
	});
}

/** Chooses a preset by typing part of its name or folder. */
export class PresetPicker extends FuzzySuggestModal<{ preset: Preset; label: string }> {
	constructor(
		app: App,
		private readonly ctx: Ctx,
		placeholder: string,
		private readonly pick: (p: Preset) => void,
		private readonly except?: string,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.emptyStateText = ctx.t("home.preset.none");
	}
	getItems(): { preset: Preset; label: string }[] {
		return allPresets(this.ctx.settings.presets).filter((p) => p.preset.id !== this.except);
	}
	getItemText(item: { preset: Preset; label: string }): string {
		return item.label;
	}
	onChooseItem(item: { preset: Preset; label: string }): void {
		this.pick(item.preset);
	}
}

/** Chooses a file (or a folder, when `folders` is set) by typing part of its path. */
export class PathPicker extends FuzzySuggestModal<TFile | TFolder> {
	constructor(
		app: App,
		placeholder: string,
		private readonly items: (TFile | TFolder)[],
		private readonly pick: (f: TFile | TFolder) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): (TFile | TFolder)[] {
		return this.items;
	}
	getItemText(f: TFile | TFolder): string {
		return f instanceof TFolder ? `${f.path}/` : f.path;
	}
	onChooseItem(f: TFile | TFolder): void {
		this.pick(f);
	}
}

/** Every visible file of the vault (and its folders, when asked), for the pickers. */
export function vaultItems(app: App, folders: boolean, keep: (f: TFile) => boolean = () => true): (TFile | TFolder)[] {
	const files: (TFile | TFolder)[] = app.vault.getFiles().filter((f) => visibleFile(f) && keep(f));
	if (folders) for (const f of app.vault.getAllLoadedFiles()) if (f instanceof TFolder && !f.isRoot() && !f.path.split("/").some((p) => p.startsWith("."))) files.push(f);
	return files;
}

/**
 * The home screen (Lyndilsaid Extension): a start page with two big tiles, Notes and Library, and
 * the notes of the vault as tiles, folder by folder. Folders open, files open in this tab; a long
 * press or a right click gives the menu (open in a new tab, rename, move, delete). New notes,
 * canvases and folders are made in the folder shown.
 */
import { FuzzySuggestModal, ItemView, Menu, Notice, TFile, TFolder, normalizePath, setIcon, type App, type TAbstractFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { pressable, type PressDrag } from "../../ui/press";
import { commandRunner } from "../../internals/app";
import { addSubmenu } from "../../ui/submenu";
import { TextPromptModal } from "../../ui/text-prompt";
import { ConfirmModal, LIBRARY_VIEW, ShelfPicker } from "../reader/library";
import { SIDECAR_SUFFIX } from "../reader/highlights";
import { FILE_KINDS, FOLDER_COLORS, autoColor, freePath, isInside, kindOf, previewOf, safeName, sortEntries, type Entry } from "./items";
import { PathPicker, PresetPicker, addToPreset, openPreset, openTabFiles, presetFromTabs, vaultItems, visibleFile } from "./preset-actions";
import { addNode, allFolders, editNode, findNode, itemsOf, moveNode, newId, removeNode, shift, trail, type Preset, type PresetNode } from "./presets";
import { TILE_MAX, TILE_MIN, type HomeSettings } from "./settings";

export const HOME_VIEW = "opc-home";
const IMAGE = /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const BOOK = /^(pdf|epub)$/i;
const SIZE_STEP = 30;
/** Kinds that are someone's own content even in a folder without notes. */
const MEDIA = new Set(["pdf", "epub", "images", "video", "audio"]);
const isNoteFile = (f: TFile) => /^(md|canvas)$/i.test(f.extension);

/** start, notes (folder = vault path), recent, presets (folder = folder of presets id), preset (folder = preset id), types (folder = kind), system. */
type Page = "start" | "notes" | "recent" | "presets" | "preset" | "types" | "system";
const PAGES: readonly Page[] = ["start", "notes", "recent", "presets", "preset", "types", "system"];

interface TileOptions {
	open?: () => void;
	menu?: (x: number, y: number) => void;
	meta?: string;
}

interface VirtualTile {
	icon: string;
	name: string;
	meta?: string;
	color?: string;
	cls?: string;
	open: () => void;
	menu?: (x: number, y: number) => void;
}

interface Item extends Entry {
	file: TAbstractFile;
}

/** Files and folders cut or copied in any home screen, waiting to be pasted. */
let clipboard: { cut: boolean; paths: string[] } | null = null;

export class HomeView extends ItemView {
	page: Page = "start";
	folder = "";
	private query = "";
	private observer: IntersectionObserver | null = null;
	/** Paths of the selected tiles (in the folder shown). */
	private selected = new Set<string>();
	/** Select mode: a tap picks a tile instead of opening it, a finger on empty space draws a lasso. */
	private selecting = false;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly ctx: ModuleContext<HomeSettings>,
	) {
		super(leaf);
		this.navigation = true;
	}

	getViewType(): string {
		return HOME_VIEW;
	}
	getDisplayText(): string {
		const t = this.ctx.t;
		switch (this.page) {
			case "notes":
				return t("home.notes");
			case "recent":
				return t("home.lastOpened");
			case "presets":
				return t("home.presets");
			case "preset": {
				const hit = findNode(this.ctx.settings.presets, this.folder);
				return hit?.node.name ?? t("home.presets");
			}
			case "types":
				return t("home.byType");
			case "system":
				return t("home.system");
			default:
				return t("home.title");
		}
	}
	override getIcon(): string {
		return "home";
	}

	override getState(): Record<string, unknown> {
		return { page: this.page, folder: this.folder };
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as { page?: unknown; folder?: unknown };
		if (PAGES.includes(s.page as Page)) this.page = s.page as Page;
		if (typeof s.folder === "string") this.folder = s.folder;
		await super.setState(state, result);
		this.render();
	}

	override async onOpen(): Promise<void> {
		this.render();
		this.registerDomEvent(this.containerEl.win, "keydown", this.onKey);
	}

	private onKey = (e: KeyboardEvent) => {
		if (this.page !== "notes" || this.app.workspace.getActiveViewOfType(HomeView) !== this) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest("input, textarea, [contenteditable='true'], .modal")) return;
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		const run = (fn: () => void) => {
			e.preventDefault();
			fn();
		};
		if (key === "escape" && (this.selected.size || this.selecting)) run(() => this.clearSelection(true));
		else if (mod && key === "a") run(() => this.selectAll());
		else if (mod && (key === "x" || key === "c") && this.selected.size) run(() => this.toClipboard([...this.selected], key === "x"));
		else if (mod && key === "v" && clipboard) run(() => void this.paste());
		else if ((key === "delete" || key === "backspace") && this.selected.size) run(() => this.removeMany([...this.selected]));
	};

	override async onClose(): Promise<void> {
		this.observer?.disconnect();
	}

	/** The folder that new files go to, while the notes are shown. */
	newFileFolder(): TFolder | null {
		if (this.page !== "notes") return null;
		const f = this.app.vault.getAbstractFileByPath(this.folder || "/");
		return f instanceof TFolder ? f : this.app.vault.getRoot();
	}

	/** Shown again when something changed in the folder on screen (or above it, for counts). */
	changed(path: string, oldPath?: string): void {
		if (this.page !== "notes") return;
		const here = this.folder;
		const hit = (p: string | undefined) => !!p && (isInside(p, here) || isInside(here, p));
		if (hit(path) || hit(oldPath)) this.render();
	}

	/** Shows the start page or a folder of the notes. */
	show(page: Page, folder = this.folder): void {
		if (folder !== this.folder || page !== this.page) this.selected.clear();
		this.page = page;
		this.folder = folder;
		this.query = "";
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	render(): void {
		this.systemCache = null;
		this.notesCache.clear();
		const el = this.contentEl;
		const scroll = el.scrollTop;
		el.empty();
		el.addClass("opc-home");
		try {
			el.style.setProperty("--opc-home-tile", `${this.ctx.settings.tileSize}px`);
			this.observer?.disconnect();
			(this.leaf as unknown as { updateHeader?(): void }).updateHeader?.();
			if (this.page === "notes") this.renderNotes();
			else if (this.page === "recent") this.renderRecent();
			else if (this.page === "presets") this.renderPresets();
			else if (this.page === "preset") this.renderPreset();
			else if (this.page === "types") this.renderTypes();
			else if (this.page === "system") this.renderSystem();
			else this.renderStart();
			el.scrollTop = scroll;
		} catch (e) {
			// Never a blank tab: say what failed, and keep a way out.
			logError("[overpowered-canvas] home: drawing the home screen failed", e);
			el.empty();
			const box = el.createDiv({ cls: "opc-home-failed" });
			box.createEl("p", { text: this.ctx.t("home.failed") });
			box.createEl("pre", { text: e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e) });
			const again = box.createEl("button", { cls: "mod-cta", text: this.ctx.t("home.retry") });
			again.addEventListener("click", () => this.show("start", ""));
		}
	}

	// ---------- start page ----------

	private renderStart(): void {
		const t = this.ctx.t;
		const el = this.contentEl.createDiv({ cls: "opc-home-start" });
		el.createEl("h1", { cls: "opc-home-hello", text: this.app.vault.getName() });
		// Quick actions: new note, search, open a PDF, new canvas, new base, the settings.
		const row = el.createDiv({ cls: "opc-home-quick" });
		const quick = (icon: string, label: string, run: () => void) => {
			const b = row.createEl("button", { cls: "opc-home-quick-btn", attr: { "aria-label": label } });
			setIcon(b.createSpan({ cls: "opc-home-quick-icon" }), icon);
			b.createSpan({ cls: "opc-home-quick-label", text: label });
			b.addEventListener("click", run);
		};
		const here = () => this.newFileParent();
		quick("file-plus", t("home.quick.note"), () => this.create(here(), "md"));
		quick("search", t("home.searchNote"), () => this.searchNote());
		quick("book-open", t("home.openPdf"), () => this.openPdf());
		quick("layout-dashboard", t("home.quick.canvas"), () => this.create(here(), "canvas"));
		quick("table", t("home.newBase"), () => this.create(here(), "base"));
		quick("settings", t("home.settings"), () => this.ctx.openPluginSettings());
		const big = el.createDiv({ cls: "opc-home-big" });
		const choice = (icon: string, label: string, run: () => void) => {
			const b = big.createDiv({ cls: "opc-home-choice", attr: { role: "button", tabindex: "0" } });
			setIcon(b.createDiv({ cls: "opc-home-choice-icon" }), icon);
			b.createDiv({ cls: "opc-home-choice-label", text: label });
			b.addEventListener("click", run);
			b.addEventListener("keydown", (e) => {
				if (e.key === "Enter" || e.key === " ") run();
			});
		};
		choice("files", t("home.notes"), () => this.show("notes", ""));
		if (activeDocument.body.hasClass("opc-mod-reader")) choice("library", t("reader.library"), () => void this.leaf.setViewState({ type: LIBRARY_VIEW, active: true }));
		const favorites = this.ctx.settings.favorites.map((p) => this.app.vault.getAbstractFileByPath(p)).filter((f): f is TAbstractFile => !!f && this.shown(f));
		this.watchPreviews();
		if (favorites.length) {
			el.createDiv({ cls: "opc-home-section", text: t("home.favorites") });
			const grid = el.createDiv({ cls: "opc-home-grid" });
			for (const f of favorites) this.tile(grid, this.entry(f), true);
		}
		// Two folders: the files opened last, and the presets.
		const grid = el.createDiv({ cls: "opc-home-grid opc-home-folders" });
		this.virtualTile(grid, { icon: "history", name: t("home.lastOpened"), meta: t("home.items", { n: this.recentFiles().length }), color: "#1098ad", open: () => this.show("recent", "") });
		this.virtualTile(grid, { icon: "layers", name: t("home.presets"), meta: t("home.items", { n: this.ctx.settings.presets.length }), color: "#7048e8", open: () => this.show("presets", "") });
	}

	/** Where new files from the start page go (Obsidian's own setting for new files). */
	private newFileParent(): TFolder {
		try {
			return this.app.fileManager.getNewFileParent("");
		} catch {
			return this.app.vault.getRoot();
		}
	}

	private searchNote(): void {
		// Obsidian's quick switcher; without it, a picker of the vault's files.
		const runner = commandRunner(this.app);
		if (runner?.executeCommandById("switcher:open")) return;
		new PathPicker(this.app, this.ctx.t("home.pickFile"), vaultItems(this.app, false), (f) => this.open(f, false)).open();
	}

	private openPdf(): void {
		const pdfs = vaultItems(this.app, false, (f) => f.extension.toLowerCase() === "pdf");
		if (!pdfs.length) return void new Notice(this.ctx.t("home.noPdf"));
		new PathPicker(this.app, this.ctx.t("home.pickFile"), pdfs, (f) => this.open(f, false)).open();
	}

	/** The files opened last that still exist, newest first. */
	private recentFiles(): TFile[] {
		const seen = new Set<string>();
		const out: TFile[] = [];
		for (const p of [...this.ctx.settings.recent, ...this.app.workspace.getLastOpenFiles()]) {
			if (seen.has(p)) continue;
			seen.add(p);
			const f = this.app.vault.getAbstractFileByPath(p);
			if (f instanceof TFile && this.shown(f)) out.push(f);
		}
		return out;
	}

	/** A tile that is not a vault file: one of the home screen's own folders. */
	private virtualTile(grid: HTMLElement, v: VirtualTile): HTMLElement {
		const tile = grid.createDiv({ cls: `opc-home-tile is-folder is-virtual ${v.cls ?? ""}`.trim() });
		if (v.color) {
			tile.addClass("has-color");
			tile.style.setProperty("--opc-folder-color", v.color);
		}
		const face = tile.createDiv({ cls: "opc-home-face" });
		setIcon(face.createDiv({ cls: "opc-home-virtual-icon" }), v.icon);
		tile.createDiv({ cls: "opc-home-name", text: v.name });
		if (v.meta) tile.createDiv({ cls: "opc-home-meta", text: v.meta });
		pressable(tile, () => v.open(), (x, y) => (v.menu ? v.menu(x, y) : v.open()), 550);
		return tile;
	}

	/** The bar of the home screen's own pages: the way back and the page's buttons. */
	private pageHead(path: { label: string; run?: () => void }[]): { actions: HTMLElement; button: (icon: string, label: string, run: () => void) => HTMLElement } {
		const t = this.ctx.t;
		const head = this.contentEl.createDiv({ cls: "opc-home-head" });
		const make = (parent: HTMLElement, icon: string, label: string, run: () => void) => {
			const b = parent.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		make(head, "home", t("home.title"), () => this.show("start", "")).addClass("opc-home-homebtn");
		const crumbs = head.createDiv({ cls: "opc-home-crumbs" });
		path.forEach((p, i) => {
			if (i) crumbs.createSpan({ cls: "opc-home-sep", text: "›" });
			const b = crumbs.createEl("button", { cls: `opc-home-crumb${i === path.length - 1 ? " is-current" : ""}`, text: p.label });
			if (p.run) b.addEventListener("click", p.run);
		});
		const actions = head.createDiv({ cls: "opc-home-actions" });
		return { actions, button: (icon, label, run) => make(actions, icon, label, run) };
	}

	// ---------- last opened ----------

	private renderRecent(): void {
		const t = this.ctx.t;
		const { button } = this.pageHead([{ label: t("home.lastOpened") }]);
		button("eraser", t("home.clearRecent"), () => void this.ctx.updateSettings({ recent: [] }));
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		this.watchPreviews();
		const files = this.recentFiles();
		if (!files.length) grid.createDiv({ cls: "opc-home-empty", text: t("home.recentEmpty") });
		for (const f of files) this.tile(grid, this.entry(f), true);
	}

	// ---------- presets ----------

	private presetTrail(folderId: string): { label: string; run?: () => void }[] {
		const t = this.ctx.t;
		return [{ label: t("home.presets"), run: () => this.show("presets", "") }, ...trail(this.ctx.settings.presets, folderId).map((f) => ({ label: f.name, run: () => this.show("presets", f.id) }))];
	}

	private setPresets(presets: PresetNode[]): void {
		void this.ctx.updateSettings({ presets });
	}

	private renderPresets(): void {
		const t = this.ctx.t;
		const tree = this.ctx.settings.presets;
		if (this.folder && findNode(tree, this.folder)?.node.kind !== "folder") this.folder = "";
		const here = this.folder;
		const { button } = this.pageHead(this.presetTrail(here));
		button("copy-plus", t("home.preset.new"), () => presetFromTabs(this.app, this.ctx, here));
		button("file-plus", t("home.preset.newEmpty"), () =>
			new TextPromptModal(this.app, t, { title: t("home.preset.newEmpty"), placeholder: t("home.preset.name") }, (name) => {
				const preset: Preset = { kind: "preset", id: newId(), name, entries: [] };
				this.setPresets(addNode(this.ctx.settings.presets, preset, here));
			}).open(),
		);
		button("folder-plus", t("home.preset.newFolder"), () =>
			new TextPromptModal(this.app, t, { title: t("home.preset.newFolder"), placeholder: t("home.folderName") }, (name) => {
				this.setPresets(addNode(this.ctx.settings.presets, { kind: "folder", id: newId(), name, items: [] }, here));
			}).open(),
		);
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		const items = itemsOf(tree, here);
		if (!items.length) grid.createDiv({ cls: "opc-home-empty", text: t("home.preset.empty") });
		items.forEach((n, i) => {
			if (n.kind !== "folder") return;
			this.virtualTile(grid, { icon: "folder", name: n.name, meta: t("home.items", { n: n.items.length }), color: autoColor(i), open: () => this.show("presets", n.id), menu: (x, y) => this.presetMenu(n, x, y) });
		});
		for (const n of items) {
			if (n.kind !== "preset") continue;
			this.virtualTile(grid, { icon: "layers", name: n.name, meta: t("home.preset.count", { n: n.entries.length }), cls: "is-preset", open: () => openPreset(this.app, this.ctx, n), menu: (x, y) => this.presetMenu(n, x, y) });
		}
	}

	/** The menu of a preset or of a folder of presets. */
	private presetMenu(n: PresetNode, x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		if (n.kind === "preset") {
			menu.addItem((i) => i.setTitle(t("home.preset.open")).setIcon("play").onClick(() => openPreset(this.app, this.ctx, n)));
			menu.addItem((i) => i.setTitle(t("home.preset.edit")).setIcon("pencil-line").onClick(() => this.show("preset", n.id)));
			menu.addItem((i) =>
				i
					.setTitle(t("home.preset.replace"))
					.setIcon("refresh-cw")
					.onClick(() => {
						const tabs = openTabFiles(this.app);
						if (!tabs.length) return void new Notice(t("home.preset.noTabs"));
						this.setPresets(
							editNode(this.ctx.settings.presets, n.id, (m) => {
								if (m.kind === "preset") m.entries = tabs;
							}),
						);
					}),
			);
		} else menu.addItem((i) => i.setTitle(t("home.open")).setIcon("folder-open").onClick(() => this.show("presets", n.id)));
		menu.addSeparator();
		menu.addItem((i) =>
			i
				.setTitle(t("home.rename"))
				.setIcon("pencil")
				.onClick(() =>
					new TextPromptModal(this.app, t, { title: t("home.rename"), value: n.name }, (name) =>
						this.setPresets(
							editNode(this.ctx.settings.presets, n.id, (m) => {
								m.name = name;
							}),
						),
					).open(),
				),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("home.preset.moveTo"))
				.setIcon("folder-input")
				.onClick(() => {
					const places = allFolders(this.ctx.settings.presets, t("home.presets")).filter((f) => !!moveNode(this.ctx.settings.presets, n.id, f.id));
					new LabelPicker(this.app, t("home.preset.moveTo"), places, (f) => {
						const moved = moveNode(this.ctx.settings.presets, n.id, f.id);
						if (moved) this.setPresets(moved);
					}).open();
				}),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("home.delete"))
				.setIcon("trash-2")
				.onClick(() =>
					new ConfirmModal(this.app, t(n.kind === "preset" ? "home.preset.deleteConfirm" : "home.preset.deleteFolderConfirm", { name: n.name }), { ok: t("home.delete"), cancel: t("common.cancel") }, () =>
						this.setPresets(removeNode(this.ctx.settings.presets, n.id)),
					).open(),
				),
		);
		menu.showAtPosition({ x, y });
	}

	private renderPreset(): void {
		const t = this.ctx.t;
		const hit = findNode(this.ctx.settings.presets, this.folder);
		if (hit?.node.kind !== "preset") {
			this.page = "presets";
			this.folder = "";
			return this.renderPresets();
		}
		const preset = hit.node;
		const { button } = this.pageHead([...this.presetTrail(hit.parent?.id ?? ""), { label: preset.name }]);
		button("play", t("home.preset.open"), () => openPreset(this.app, this.ctx, preset));
		button("file-plus", t("home.preset.addNote"), () => new PathPicker(this.app, t("home.pickFile"), vaultItems(this.app, true), (f) => addToPreset(this.ctx, preset.id, [f.path])).open());
		button("copy-plus", t("home.preset.addTabs"), () => {
			const tabs = openTabFiles(this.app);
			if (!tabs.length) return void new Notice(t("home.preset.noTabs"));
			addToPreset(this.ctx, preset.id, tabs);
		});
		button("pencil", t("home.rename"), () =>
			new TextPromptModal(this.app, t, { title: t("home.rename"), value: preset.name }, (name) =>
				this.setPresets(
					editNode(this.ctx.settings.presets, preset.id, (m) => {
						m.name = name;
					}),
				),
			).open(),
		);
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		this.watchPreviews();
		if (!preset.entries.length) grid.createDiv({ cls: "opc-home-empty", text: t("home.preset.emptyOne") });
		preset.entries.forEach((path, index) => {
			const menu = (x: number, y: number) => this.entryMenu(preset, index, x, y);
			const f = this.app.vault.getAbstractFileByPath(path);
			const meta = `${index + 1}`;
			if (f) this.tile(grid, this.entry(f), true, { menu, meta });
			else this.virtualTile(grid, { icon: "file-x", name: path.split("/").pop() ?? path, meta: t("home.preset.missing", { path }), cls: "is-missing", open: () => undefined, menu });
		});
	}

	/** The menu of one entry of a preset: its place in the order, another preset, out. */
	private entryMenu(preset: Preset, index: number, x: number, y: number): void {
		const t = this.ctx.t;
		const path = preset.entries[index];
		if (path === undefined) return;
		const setEntries = (entries: string[]) =>
			this.setPresets(
				editNode(this.ctx.settings.presets, preset.id, (m) => {
					if (m.kind === "preset") m.entries = entries;
				}),
			);
		const menu = new Menu();
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f) menu.addItem((i) => i.setTitle(t("home.open")).setIcon("file").onClick(() => this.open(f, false)));
		if (index > 0) menu.addItem((i) => i.setTitle(t("home.preset.earlier")).setIcon("arrow-left").onClick(() => setEntries(shift(preset.entries, index, -1))));
		if (index < preset.entries.length - 1) menu.addItem((i) => i.setTitle(t("home.preset.later")).setIcon("arrow-right").onClick(() => setEntries(shift(preset.entries, index, 1))));
		menu.addItem((i) =>
			i
				.setTitle(t("home.preset.moveEntry"))
				.setIcon("folder-input")
				.onClick(() =>
					new PresetPicker(
						this.app,
						this.ctx,
						t("home.preset.pick"),
						(to) => {
							let next = editNode(this.ctx.settings.presets, preset.id, (m) => {
								if (m.kind === "preset") m.entries.splice(index, 1);
							});
							next = editNode(next, to.id, (m) => {
								if (m.kind === "preset" && !m.entries.includes(path)) m.entries.push(path);
							});
							this.setPresets(next);
						},
						preset.id,
					).open(),
				),
		);
		menu.addItem((i) => i.setTitle(t("home.preset.remove")).setIcon("x").onClick(() => setEntries(preset.entries.filter((_, k) => k !== index))));
		menu.showAtPosition({ x, y });
	}

	// ---------- by file type, system folders ----------

	private renderTypes(): void {
		const t = this.ctx.t;
		const kind = FILE_KINDS.find((k) => k.key === this.folder);
		const root = { label: t("home.notes"), run: () => this.show("notes", "") };
		const files = this.app.vault.getFiles().filter((f) => visibleFile(f));
		if (!kind) {
			this.pageHead([root, { label: t("home.byType") }]);
			const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
			FILE_KINDS.forEach((k, i) => {
				const n = files.filter((f) => kindOf(f.extension) === k.key).length;
				if (n) this.virtualTile(grid, { icon: k.icon, name: t(`home.kind.${k.key}` as "home.kind.notes"), meta: t("home.files", { n }), color: autoColor(i), open: () => this.show("types", k.key) });
			});
			return;
		}
		const { actions } = this.pageHead([root, { label: t("home.byType"), run: () => this.show("types", "") }, { label: t(`home.kind.${kind.key}` as "home.kind.notes") }]);
		const search = actions.createEl("input", { cls: "opc-home-search", attr: { type: "search", placeholder: t("home.search") } });
		search.value = this.query;
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		const fill = () => {
			grid.empty();
			this.watchPreviews();
			const q = this.query.trim().toLocaleLowerCase();
			const list = sortEntries(
				files.filter((f) => kindOf(f.extension) === kind.key && (!q || f.path.toLocaleLowerCase().includes(q))).map((f) => this.entry(f)),
				this.ctx.settings.sort,
			);
			if (!list.length) grid.createDiv({ cls: "opc-home-empty", text: t("home.noMatch") });
			for (const it of list) this.tile(grid, it, true);
		};
		search.addEventListener("input", () => {
			this.query = search.value;
			fill();
		});
		fill();
	}

	/** Folders kept in the System folder: the plugin's own files folder, and those put there from their menu. */
	private isSystem(path: string): boolean {
		return this.systemSet().has(path);
	}

	/** Paths of the System folders, worked out once per drawing. */
	private systemCache: Set<string> | null = null;
	/** Whether a folder holds a note or a canvas (at any depth), once per drawing. */
	private notesCache = new Map<string, boolean>();

	private systemSet(): Set<string> {
		if (this.systemCache) return this.systemCache;
		const set = new Set<string>([normalizePath(this.ctx.filesFolder()), ...this.ctx.settings.systemFolders]);
		// By themselves: folders at the top of the vault with no note or canvas inside and files that
		// are not pictures, books, videos or sounds (plugin folders: scripts, snippets, data).
		if (this.ctx.settings.notesOnly)
			for (const c of this.app.vault.getRoot().children) {
				if (!(c instanceof TFolder) || !this.shown(c) || this.hasNotes(c)) continue;
				if (this.hasOtherFiles(c)) set.add(c.path);
			}
		this.systemCache = set;
		return set;
	}

	private hasNotes(f: TFolder): boolean {
		const known = this.notesCache.get(f.path);
		if (known !== undefined) return known;
		let yes = false;
		for (const c of f.children) {
			if (!this.shown(c)) continue;
			if (c instanceof TFile ? isNoteFile(c) : c instanceof TFolder && this.hasNotes(c)) {
				yes = true;
				break;
			}
		}
		this.notesCache.set(f.path, yes);
		return yes;
	}

	private hasOtherFiles(f: TFolder): boolean {
		for (const c of f.children) {
			if (!this.shown(c)) continue;
			if (c instanceof TFile && !MEDIA.has(kindOf(c.extension))) return true;
			if (c instanceof TFolder && this.hasOtherFiles(c)) return true;
		}
		return false;
	}

	/**
	 * What a folder shows. In the notes (setting on): only notes, canvases and the folders that hold
	 * some, without the System folders; pictures, books and other files are in By file type. Inside a
	 * System folder (or a folder without notes), everything.
	 */
	private kidsOf(f: TFolder): TAbstractFile[] {
		const all = f.children.filter((c) => this.shown(c));
		if (!this.ctx.settings.notesOnly || this.isSystem(f.path) || (!f.isRoot() && !this.hasNotes(f))) return all;
		return all.filter((c) => (c instanceof TFile ? isNoteFile(c) : c instanceof TFolder && this.hasNotes(c) && !this.isSystem(c.path)));
	}

	private systemFolders(): TFolder[] {
		return [...this.systemSet()].map((p) => this.app.vault.getAbstractFileByPath(p)).filter((f): f is TFolder => f instanceof TFolder);
	}

	private renderSystem(): void {
		const t = this.ctx.t;
		this.pageHead([{ label: t("home.notes"), run: () => this.show("notes", "") }, { label: t("home.system") }]);
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		const folders = this.systemFolders();
		if (!folders.length) grid.createDiv({ cls: "opc-home-empty", text: t("home.system.empty") });
		for (const f of sortEntries(folders.map((d) => this.entry(d)), "name")) this.tile(grid, f, true);
	}

	// ---------- notes ----------

	private current(): TFolder {
		const f = this.app.vault.getAbstractFileByPath(this.folder || "/");
		if (f instanceof TFolder) return f;
		this.folder = "";
		return this.app.vault.getRoot();
	}

	private renderNotes(): void {
		const t = this.ctx.t;
		const folder = this.current();
		const head = this.contentEl.createDiv({ cls: "opc-home-head" });
		const button = (parent: HTMLElement, icon: string, label: string, run: () => void, cls = "") => {
			const b = parent.createEl("button", { cls: `clickable-icon ${cls}`.trim(), attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
			return b;
		};
		button(head, "home", t("home.title"), () => this.show("start"), "opc-home-homebtn");
		const crumbs = head.createDiv({ cls: "opc-home-crumbs" });
		const parts = folder.isRoot() ? [] : folder.path.split("/");
		const crumb = (label: string, path: string, last: boolean) => {
			const b = crumbs.createEl("button", { cls: `opc-home-crumb${last ? " is-current" : ""}`, text: label, attr: { "data-drop": path || "/" } });
			b.addEventListener("click", () => this.show("notes", path));
		};
		crumb(t("home.notes"), "", !parts.length);
		parts.forEach((p, i) => {
			crumbs.createSpan({ cls: "opc-home-sep", text: "›" });
			crumb(p, parts.slice(0, i + 1).join("/"), i === parts.length - 1);
		});
		const actions = head.createDiv({ cls: "opc-home-actions" });
		const search = actions.createEl("input", { cls: "opc-home-search", attr: { type: "search", placeholder: t("home.search") } });
		search.value = this.query;
		button(actions, "file-plus", t("home.newNote"), () => this.create(folder, "md"));
		button(actions, "layout-dashboard", t("home.newCanvas"), () => this.create(folder, "canvas"));
		button(actions, "folder-plus", t("home.newFolder"), () => this.newFolder(folder));
		button(actions, this.ctx.settings.sort === "modified" ? "clock" : "arrow-down-a-z", t(this.ctx.settings.sort === "modified" ? "home.sortModified" : "home.sortName"), () =>
			void this.ctx.updateSettings({ sort: this.ctx.settings.sort === "modified" ? "name" : "modified" }),
		);
		const sel = button(actions, "check-square", t("home.select"), () => {
			this.selecting = !this.selecting;
			if (!this.selecting) this.selected.clear();
			this.render();
		});
		sel.toggleClass("is-active", this.selecting);
		if (clipboard) button(actions, "clipboard-paste", t("home.paste", { n: clipboard.paths.length }), () => void this.paste(), "opc-home-paste");
		const smaller = button(actions, "minus", t("home.smaller"), () => this.resize(-SIZE_STEP));
		const bigger = button(actions, "plus", t("home.bigger"), () => this.resize(SIZE_STEP));
		smaller.toggleClass("is-disabled", this.ctx.settings.tileSize <= TILE_MIN);
		bigger.toggleClass("is-disabled", this.ctx.settings.tileSize >= TILE_MAX);
		// Present selection: what can be done with it.
		this.selected = new Set([...this.selected].filter((p) => this.exists(p)));
		if (this.selected.size || this.selecting) {
			const bar = head.createDiv({ cls: "opc-home-selbar" });
			bar.createSpan({ cls: "opc-home-selcount", text: t("home.selected", { n: this.selected.size }) });
			const many = [...this.selected];
			button(bar, "check-check", t("home.selectAll"), () => this.selectAll());
			if (many.length) {
				button(bar, "scissors", t("home.cut"), () => this.toClipboard(many, true));
				button(bar, "copy", t("home.copy"), () => this.toClipboard(many, false));
				button(bar, "folder-input", t("home.move"), () => this.moveManyTo(many));
				button(bar, "star", t("home.pin"), () => this.pin(many, true));
				button(bar, "trash-2", t("home.delete"), () => this.removeMany(many));
			}
			button(bar, "x", t("home.clear"), () => this.clearSelection(true));
		}
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
		grid.toggleClass("is-selecting", this.selecting);
		this.lasso(grid);
		search.addEventListener("input", () => {
			this.query = search.value;
			this.fill(folder, grid);
		});
		this.fill(folder, grid);
	}

	private resize(by: number): void {
		const size = Math.min(TILE_MAX, Math.max(TILE_MIN, this.ctx.settings.tileSize + by));
		if (size !== this.ctx.settings.tileSize) void this.ctx.updateSettings({ tileSize: size });
	}

	private shown(f: TAbstractFile): boolean {
		if (f.name.startsWith(".")) return false;
		return !(f instanceof TFile && f.path.endsWith(SIDECAR_SUFFIX));
	}

	private entry(f: TAbstractFile): Item {
		if (f instanceof TFolder) {
			let mtime = 0;
			for (const c of f.children) if (c instanceof TFile) mtime = Math.max(mtime, c.stat.mtime);
			return { name: f.name, path: f.path, folder: true, mtime, file: f };
		}
		const file = f as TFile;
		return { name: file.extension === "md" ? file.basename : file.name, path: file.path, folder: false, mtime: file.stat.mtime, file };
	}

	private fill(folder: TFolder, grid: HTMLElement): void {
		grid.empty();
		this.watchPreviews();
		const q = this.query.trim().toLocaleLowerCase();
		const found: Item[] = [];
		if (q) {
			const walk = (f: TFolder) => {
				for (const c of this.kidsOf(f)) {
					if (c.name.toLocaleLowerCase().includes(q)) found.push(this.entry(c));
					if (c instanceof TFolder) walk(c);
				}
			};
			walk(folder);
		} else for (const c of this.kidsOf(folder)) found.push(this.entry(c));
		const items = sortEntries(found, this.ctx.settings.sort);
		// At the top of the notes: the System folder (plugin folders) and the files by type.
		if (!q && folder.isRoot()) {
			const t = this.ctx.t;
			const system = this.systemFolders();
			if (system.length) this.virtualTile(grid, { icon: "cog", name: t("home.system"), meta: t("home.items", { n: system.length }), color: "#868e96", open: () => this.show("system", "") });
			this.virtualTile(grid, { icon: "shapes", name: t("home.byType"), meta: t("home.files", { n: this.app.vault.getFiles().filter((f) => visibleFile(f)).length }), color: "#f59f00", open: () => this.show("types", "") });
		}
		if (!items.length) grid.createDiv({ cls: "opc-home-empty", text: this.ctx.t(q ? "home.noMatch" : "home.emptyFolder") });
		for (const it of items) this.tile(grid, it, !!q);
	}

	private watchPreviews(): void {
		this.observer?.disconnect();
		this.observer = new IntersectionObserver(
			(entries) => {
				for (const e of entries) {
					if (!e.isIntersecting) continue;
					const el = e.target as HTMLElement;
					this.observer?.unobserve(el);
					const file = this.app.vault.getAbstractFileByPath(el.dataset.path ?? "");
					if (file instanceof TFile)
						void this.app.vault.cachedRead(file).then((text) => {
							const p = previewOf(text);
							if (p) el.setText(p);
						});
				}
			},
			{ root: this.contentEl, rootMargin: "200px" },
		);
	}

	private tile(grid: HTMLElement, it: Item, where: boolean, opts: TileOptions = {}): void {
		const t = this.ctx.t;
		const f = it.file;
		const tile = grid.createDiv({ cls: "opc-home-tile", attr: { "data-path": f.path } });
		if (this.selected.has(f.path)) tile.addClass("is-selected");
		if (clipboard?.cut && clipboard.paths.includes(f.path)) tile.addClass("is-cut");
		const face = tile.createDiv({ cls: "opc-home-face" });
		if (f instanceof TFolder) {
			tile.addClass("is-folder");
			tile.dataset.drop = f.path;
			const color = this.colorOf(f);
			if (color) {
				tile.addClass("has-color");
				tile.style.setProperty("--opc-folder-color", color);
			}
			if (this.ctx.settings.folderLook === "name") {
				tile.addClass("is-name-only");
				face.createDiv({ cls: "opc-home-folder-name", text: f.name });
			} else this.folderContents(face, f);
		} else if (f instanceof TFile) {
			const ext = f.extension.toLowerCase();
			if (ext === "md") {
				tile.addClass("is-note");
				const text = face.createDiv({ cls: "opc-home-preview" });
				if (this.ctx.settings.preview) {
					text.dataset.path = f.path;
					this.observer?.observe(text);
				} else setIcon(text, "file-text");
			} else if (ext === "canvas") {
				tile.addClass("is-canvas");
				setIcon(face, "layout-dashboard");
			} else if (IMAGE.test(ext)) {
				tile.addClass("is-image");
				face.createEl("img", { attr: { src: this.app.vault.getResourcePath(f), alt: "", loading: "lazy" } });
			} else if (BOOK.test(ext)) {
				tile.addClass("is-book");
				setIcon(face, "book-open");
			} else setIcon(face, "file");
			if (ext !== "md") face.createDiv({ cls: "opc-home-kind", text: ext.toUpperCase() });
		}
		if (!tile.hasClass("is-name-only")) tile.createDiv({ cls: "opc-home-name", text: it.name });
		const meta = [opts.meta ?? "", f instanceof TFolder ? t("home.items", { n: this.kidsOf(f).length }) : ""].filter(Boolean).join(" · ");
		const place = where && f.parent && !f.parent.isRoot() ? f.parent.path : "";
		if (meta || place) tile.createDiv({ cls: "opc-home-meta", text: [place, meta].filter(Boolean).join(" · ") });
		pressable(
			tile,
			(e) => {
				if (this.page === "notes" && (this.selecting || e?.shiftKey || e?.ctrlKey || e?.metaKey)) this.toggleSelected(f.path);
				else if (opts.open) opts.open();
				else this.open(f, false);
			},
			(x, y) => (opts.menu ? opts.menu(x, y) : this.menu(f, x, y)),
			550,
			this.dragOf(tile, f),
		);
	}

	/** A folder's color: chosen in its menu, else one of its own among its sibling folders (setting). */
	private colorOf(f: TFolder): string | null {
		const chosen = this.ctx.settings.folderColors[f.path];
		if (chosen) return chosen;
		if (!this.ctx.settings.autoColors || !f.parent) return null;
		const siblings = f.parent.children.filter((c): c is TFolder => c instanceof TFolder && this.shown(c)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
		return autoColor(Math.max(0, siblings.indexOf(f)));
	}

	/** What a folder holds, in a few lines on its tile. */
	private folderContents(face: HTMLElement, f: TFolder): void {
		const kids = sortEntries(this.kidsOf(f).map((c) => this.entry(c)), this.ctx.settings.sort);
		if (!kids.length) {
			setIcon(face, "folder");
			return;
		}
		face.addClass("has-list");
		const list = face.createDiv({ cls: "opc-home-inside" });
		const max = 6;
		for (const k of kids.slice(0, max)) {
			const row = list.createDiv({ cls: `opc-home-inside-row${k.folder ? " is-folder" : ""}` });
			setIcon(row.createSpan({ cls: "opc-home-inside-icon" }), k.folder ? "folder" : (k.file as TFile).extension === "canvas" ? "layout-dashboard" : "file-text");
			row.createSpan({ cls: "opc-home-inside-name", text: k.name });
		}
		if (kids.length > max) list.createDiv({ cls: "opc-home-inside-more", text: this.ctx.t("home.more", { n: kids.length - max }) });
	}

	// ---------- dragging tiles into folders ----------

	private dragOf(tile: HTMLElement, f: TAbstractFile): PressDrag {
		let ghost: HTMLElement | null = null;
		let over: HTMLElement | null = null;
		const targetAt = (x: number, y: number): HTMLElement | null => {
			const hit = this.contentEl.doc.elementFromPoint(x, y);
			const el = hit?.closest<HTMLElement>("[data-drop]") ?? null;
			if (!el || el === tile || !this.contentEl.contains(el)) return null;
			const group = this.selected.has(f.path) ? [...this.selected] : [f.path];
			const to = el.dataset.drop ?? "";
			return group.some((p) => p === to) ? null : group.some((p) => this.canMove(this.app.vault.getAbstractFileByPath(p), to)) ? el : null;
		};
		const mark = (el: HTMLElement | null) => {
			if (el === over) return;
			over?.removeClass("is-drop");
			over = el;
			over?.addClass("is-drop");
		};
		return {
			start: (x, y) => {
				const r = tile.getBoundingClientRect();
				ghost = this.contentEl.doc.body.createDiv({ cls: "opc-home-ghost" });
				ghost.appendChild(tile.cloneNode(true));
				const n = this.selected.has(f.path) ? this.selected.size : 1;
				if (n > 1) ghost.createDiv({ cls: "opc-home-ghost-count", text: String(n) });
				ghost.setCssStyles({ width: `${r.width}px`, left: `${x}px`, top: `${y}px` });
				ghost.dataset.dx = String(x - r.left);
				ghost.dataset.dy = String(y - r.top);
				tile.addClass("is-dragging");
			},
			move: (x, y) => {
				if (ghost) ghost.setCssStyles({ left: `${x - Number(ghost.dataset.dx)}px`, top: `${y - Number(ghost.dataset.dy)}px` });
				mark(targetAt(x, y));
			},
			end: (x, y, cancelled) => {
				const target = cancelled ? null : targetAt(x, y);
				mark(null);
				ghost?.remove();
				ghost = null;
				tile.removeClass("is-dragging");
				const to = target?.dataset.drop;
				if (to === undefined) return;
				const group = this.selected.has(f.path) ? [...this.selected] : [f.path];
				void this.moveManyInto(group, to);
			},
		};
	}

	/** True when `f` can go into the folder at `to` (not where it already is, not into itself). */
	private canMove(f: TAbstractFile | null, to: string): boolean {
		if (!f) return false;
		const dest = this.app.vault.getAbstractFileByPath(to || "/");
		if (!(dest instanceof TFolder)) return false;
		if (f.parent === dest) return false;
		return !(f instanceof TFolder && (dest === f || isInside(dest.path, f.path)) && !dest.isRoot());
	}

	/** Moves files and folders into the folder at `to`; a name taken there gets a number. */
	private async moveManyInto(paths: readonly string[], to: string): Promise<void> {
		const dest = this.app.vault.getAbstractFileByPath(to || "/");
		if (!(dest instanceof TFolder)) return;
		const dir = dest.isRoot() ? "" : dest.path;
		for (const p of paths) {
			const f = this.app.vault.getAbstractFileByPath(p);
			if (!f || !this.canMove(f, dest.path)) continue;
			const [base, ext] = f instanceof TFile ? [f.basename, f.extension] : [f.name, ""];
			try {
				await this.app.fileManager.renameFile(f, normalizePath(freePath(this.exists, dir, base, ext)));
			} catch (e) {
				new Notice(this.ctx.t("home.failed", { error: e instanceof Error ? e.message : String(e) }));
			}
		}
		this.selected.clear();
		this.render();
	}

	// ---------- selection, cut, copy, paste ----------

	private toggleSelected(path: string): void {
		if (this.selected.has(path)) this.selected.delete(path);
		else this.selected.add(path);
		this.render();
	}

	private selectAll(): void {
		for (const el of Array.from(this.contentEl.querySelectorAll<HTMLElement>(".opc-home-grid .opc-home-tile[data-path]"))) this.selected.add(el.dataset.path!);
		this.render();
	}

	private clearSelection(leaveMode: boolean): void {
		this.selected.clear();
		if (leaveMode) this.selecting = false;
		this.render();
	}

	/** Draws a lasso on the empty space of the grid (mouse always; finger or pen in select mode). */
	private lasso(grid: HTMLElement): void {
		let box: HTMLElement | null = null;
		let start = { x: 0, y: 0 };
		let before = new Set<string>();
		let pointer = -1;
		grid.addEventListener("pointerdown", (e) => {
			if ((e.target as HTMLElement).closest(".opc-home-tile") || e.button !== 0) return;
			if (e.pointerType !== "mouse" && !this.selecting) return;
			pointer = e.pointerId;
			start = { x: e.clientX, y: e.clientY };
			before = e.shiftKey || e.ctrlKey || e.metaKey || this.selecting ? new Set(this.selected) : new Set();
			box = this.contentEl.doc.body.createDiv({ cls: "opc-home-lasso" });
			box.setCssStyles({ left: `${start.x}px`, top: `${start.y}px`, width: "0px", height: "0px" });
			try {
				grid.setPointerCapture(e.pointerId);
			} catch {
				// Gone already.
			}
		});
		grid.addEventListener(
			"touchmove",
			(e) => {
				if (box) e.preventDefault();
			},
			{ passive: false },
		);
		grid.addEventListener("pointermove", (e) => {
			if (!box || e.pointerId !== pointer) return;
			const x1 = Math.min(start.x, e.clientX);
			const y1 = Math.min(start.y, e.clientY);
			const x2 = Math.max(start.x, e.clientX);
			const y2 = Math.max(start.y, e.clientY);
			box.setCssStyles({ left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` });
			const picked = new Set(before);
			for (const el of Array.from(grid.querySelectorAll<HTMLElement>(".opc-home-tile[data-path]"))) {
				const r = el.getBoundingClientRect();
				const hit = r.left < x2 && r.right > x1 && r.top < y2 && r.bottom > y1;
				if (hit) picked.add(el.dataset.path!);
				el.toggleClass("is-selected", picked.has(el.dataset.path!));
			}
			this.selected = picked;
		});
		const end = (e: PointerEvent) => {
			if (!box || e.pointerId !== pointer) return;
			const small = Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6;
			box.remove();
			box = null;
			// A click on empty space clears the selection.
			if (small && !this.selecting) this.selected.clear();
			this.render();
		};
		grid.addEventListener("pointerup", end);
		grid.addEventListener("pointercancel", end);
	}

	private toClipboard(paths: readonly string[], cut: boolean): void {
		clipboard = { cut, paths: [...paths] };
		new Notice(this.ctx.t(cut ? "home.cutDone" : "home.copied", { n: paths.length }));
		this.selected.clear();
		this.selecting = false;
		this.render();
	}

	/** What was cut or copied goes into the folder shown. */
	async paste(): Promise<void> {
		const clip = clipboard;
		if (!clip || this.page !== "notes") return;
		const dest = this.current();
		const dir = dest.isRoot() ? "" : dest.path;
		if (clip.cut) {
			clipboard = null;
			await this.moveManyInto(clip.paths, dest.path);
			return;
		}
		const copy = async (f: TAbstractFile, into: string): Promise<void> => {
			if (f instanceof TFile) {
				await this.app.vault.copy(f, normalizePath(freePath(this.exists, into, f.basename, f.extension)));
			} else if (f instanceof TFolder) {
				if (into === f.path || isInside(into, f.path)) return; // Not into itself.
				const path = normalizePath(freePath(this.exists, into, f.name, ""));
				await this.app.vault.createFolder(path);
				for (const c of [...f.children]) await copy(c, path);
			}
		};
		for (const p of clip.paths) {
			const f = this.app.vault.getAbstractFileByPath(p);
			if (!f) continue;
			try {
				await copy(f, dir);
			} catch (e) {
				new Notice(this.ctx.t("home.failed", { error: e instanceof Error ? e.message : String(e) }));
			}
		}
		this.render();
	}

	private pin(paths: readonly string[], on: boolean): void {
		const now = this.ctx.settings.favorites;
		const favorites = on ? [...now, ...paths.filter((p) => !now.includes(p))] : now.filter((p) => !paths.includes(p));
		void this.ctx.updateSettings({ favorites });
	}

	private moveManyTo(paths: readonly string[]): void {
		const folders: TFolder[] = [];
		const walk = (d: TFolder) => {
			if (paths.some((p) => d.path === p || (isInside(d.path, p) && !d.isRoot()))) return;
			if (!d.name.startsWith(".")) folders.push(d);
			for (const c of d.children) if (c instanceof TFolder) walk(c);
		};
		walk(this.app.vault.getRoot());
		new ShelfPicker(this.app, this.ctx.t("home.move"), folders, (to) => void this.moveManyInto(paths, to.path)).open();
	}

	private removeMany(paths: readonly string[]): void {
		const t = this.ctx.t;
		if (paths.length === 1) {
			const f = this.app.vault.getAbstractFileByPath(paths[0]!);
			if (f) this.remove(f);
			return;
		}
		new ConfirmModal(this.app, t("home.deleteMany", { n: paths.length }), { ok: t("home.delete"), cancel: t("common.cancel") }, () => {
			void (async () => {
				for (const p of paths) {
					const f = this.app.vault.getAbstractFileByPath(p);
					if (f) await this.app.fileManager.trashFile(f);
				}
				this.selected.clear();
				this.render();
			})();
		}).open();
	}

	private open(f: TAbstractFile, newTab: boolean): void {
		if (f instanceof TFolder) return this.show("notes", f.isRoot() ? "" : f.path);
		if (!(f instanceof TFile)) return;
		const leaf = newTab ? this.app.workspace.getLeaf("tab") : this.leaf;
		void leaf.openFile(f, { active: true });
	}

	private menu(f: TAbstractFile, x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		if (this.selected.has(f.path) && this.selected.size > 1) {
			const many = [...this.selected];
			menu.addItem((i) => i.setTitle(t("home.selected", { n: many.length })).setIcon("check-square").setDisabled(true));
			menu.addItem((i) => i.setTitle(t("home.cut")).setIcon("scissors").onClick(() => this.toClipboard(many, true)));
			menu.addItem((i) => i.setTitle(t("home.copy")).setIcon("copy").onClick(() => this.toClipboard(many, false)));
			menu.addItem((i) => i.setTitle(t("home.move")).setIcon("folder-input").onClick(() => this.moveManyTo(many)));
			menu.addItem((i) => i.setTitle(t("home.pin")).setIcon("star").onClick(() => this.pin(many, true)));
			menu.addItem((i) => i.setTitle(t("home.delete")).setIcon("trash-2").onClick(() => this.removeMany(many)));
			menu.addItem((i) => i.setTitle(t("home.clear")).setIcon("x").onClick(() => this.clearSelection(true)));
			menu.showAtPosition({ x, y });
			return;
		}
		menu.addItem((i) => i.setTitle(t("home.open")).setIcon(f instanceof TFolder ? "folder-open" : "file").onClick(() => this.open(f, false)));
		if (f instanceof TFile) menu.addItem((i) => i.setTitle(t("home.openNewTab")).setIcon("file-plus").onClick(() => this.open(f, true)));
		if (f instanceof TFolder) {
			menu.addItem((i) => i.setTitle(t("home.newNote")).setIcon("file-plus").onClick(() => this.create(f, "md")));
			menu.addItem((i) => i.setTitle(t("home.newCanvas")).setIcon("layout-dashboard").onClick(() => this.create(f, "canvas")));
		}
		menu.addItem((i) =>
			i
				.setTitle(t("home.preset.addTo"))
				.setIcon("layers")
				.onClick(() =>
					new PresetPicker(this.app, this.ctx, t("home.preset.pick"), (p) => {
						addToPreset(this.ctx, p.id, [f.path]);
						new Notice(t("home.preset.added", { name: p.name }));
					}).open(),
				),
		);
		if (f instanceof TFolder && f.path !== normalizePath(this.ctx.filesFolder())) {
			const sys = this.ctx.settings.systemFolders.includes(f.path);
			menu.addItem((i) =>
				i
					.setTitle(t(sys ? "home.system.remove" : "home.system.add"))
					.setIcon("cog")
					.onClick(() => void this.ctx.updateSettings({ systemFolders: sys ? this.ctx.settings.systemFolders.filter((p) => p !== f.path) : [...this.ctx.settings.systemFolders, f.path] })),
			);
		}
		const fav = this.ctx.settings.favorites.includes(f.path);
		menu.addItem((i) => i.setTitle(t(fav ? "home.unpin" : "home.pin")).setIcon(fav ? "star-off" : "star").onClick(() => this.pin([f.path], !fav)));
		if (this.page === "notes") {
			menu.addItem((i) =>
				i
					.setTitle(t("home.select"))
					.setIcon("check-square")
					.onClick(() => {
						this.selecting = true;
						this.toggleSelected(f.path);
					}),
			);
			menu.addItem((i) => i.setTitle(t("home.cut")).setIcon("scissors").onClick(() => this.toClipboard([f.path], true)));
			menu.addItem((i) => i.setTitle(t("home.copy")).setIcon("copy").onClick(() => this.toClipboard([f.path], false)));
		}
		if (f instanceof TFolder)
			addSubmenu(menu, t("home.color"), "palette", (sub) => {
				const set = (color: string | null) => {
					const next = { ...this.ctx.settings.folderColors };
					if (color) next[f.path] = color;
					else delete next[f.path];
					void this.ctx.updateSettings({ folderColors: next });
				};
				sub.addItem((i) => i.setTitle(t("home.colorAuto")).setIcon("wand").onClick(() => set(null)));
				for (const c of FOLDER_COLORS)
					sub.addItem((i) => {
						i.setTitle(c).setIcon("circle").onClick(() => set(c));
						const icon = (i as unknown as { iconEl?: HTMLElement }).iconEl;
						icon?.style.setProperty("color", c);
						icon?.querySelector("svg")?.setAttribute("fill", c);
					});
			});
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(t("home.rename")).setIcon("pencil").onClick(() => this.rename(f)));
		menu.addItem((i) => i.setTitle(t("home.move")).setIcon("folder-input").onClick(() => this.moveTo(f)));
		menu.addItem((i) => i.setTitle(t("home.delete")).setIcon("trash-2").onClick(() => this.remove(f)));
		menu.showAtPosition({ x, y });
	}

	private exists = (path: string) => !!this.app.vault.getAbstractFileByPath(normalizePath(path));

	/** A new note or canvas in `folder`: its name is asked first, then it opens in this tab. */
	create(folder: TFolder, ext: "md" | "canvas" | "base"): void {
		const t = this.ctx.t;
		const base = t(ext === "md" ? "home.untitled" : ext === "base" ? "home.untitledBase" : "home.untitledCanvas");
		const dir = folder.isRoot() ? "" : folder.path;
		new TextPromptModal(this.app, t, { title: t(ext === "md" ? "home.newNote" : ext === "base" ? "home.newBase" : "home.newCanvas"), value: base }, (name) => {
			const clean = safeName(name) || base;
			const path = normalizePath(freePath(this.exists, dir, clean, ext));
			const content = ext === "canvas" ? JSON.stringify({ nodes: [], edges: [] }) : ext === "base" ? "views:\n  - type: table\n    name: Table\n" : "";
			void this.app.vault.create(path, content).then(
				(file) => this.leaf.openFile(file, { active: true, state: ext === "md" ? { mode: "source" } : undefined }),
				(e) => new Notice(t("home.failed", { error: e instanceof Error ? e.message : String(e) })),
			);
		}).open();
	}

	private newFolder(parent: TFolder): void {
		const t = this.ctx.t;
		new TextPromptModal(this.app, t, { title: t("home.newFolder"), placeholder: t("home.folderName") }, (name) => {
			const clean = safeName(name);
			if (!clean) return;
			const path = normalizePath(freePath(this.exists, parent.isRoot() ? "" : parent.path, clean, ""));
			void this.app.vault.createFolder(path).then(
				() => this.render(),
				(e) => new Notice(t("home.failed", { error: e instanceof Error ? e.message : String(e) })),
			);
		}).open();
	}

	private rename(f: TAbstractFile): void {
		const t = this.ctx.t;
		const file = f instanceof TFile ? f : null;
		const current = file ? file.basename : f.name;
		new TextPromptModal(this.app, t, { title: t("home.rename"), value: current }, (name) => {
			const clean = safeName(name);
			if (!clean || clean === current) return;
			const dir = f.parent && !f.parent.isRoot() ? `${f.parent.path}/` : "";
			const path = normalizePath(`${dir}${clean}${file ? `.${file.extension}` : ""}`);
			if (this.exists(path)) return void new Notice(t("home.exists"));
			void this.app.fileManager.renameFile(f, path).then(() => this.render());
		}).open();
	}

	private moveTo(f: TAbstractFile): void {
		const t = this.ctx.t;
		const folders: TFolder[] = [];
		const walk = (d: TFolder) => {
			if (d === f || (f instanceof TFolder && isInside(d.path, f.path) && !d.isRoot())) return;
			if (!d.name.startsWith(".")) folders.push(d);
			for (const c of d.children) if (c instanceof TFolder) walk(c);
		};
		walk(this.app.vault.getRoot());
		new ShelfPicker(this.app, t("home.move"), folders, (to) => {
			const path = normalizePath(`${to.isRoot() ? "" : `${to.path}/`}${f.name}`);
			if (this.exists(path)) return void new Notice(t("home.exists"));
			void this.app.fileManager.renameFile(f, path).then(() => this.render());
		}).open();
	}

	private remove(f: TAbstractFile): void {
		const t = this.ctx.t;
		const name = f instanceof TFile && f.extension === "md" ? f.basename : f.name;
		new ConfirmModal(this.app, t(f instanceof TFolder ? "home.deleteFolderConfirm" : "home.deleteConfirm", { name }), { ok: t("home.delete"), cancel: t("common.cancel") }, () => {
			void this.app.fileManager.trashFile(f).then(() => this.render());
		}).open();
	}
}

/** Chooses one of a few labelled places (folders of presets). */
class LabelPicker extends FuzzySuggestModal<{ id: string; label: string }> {
	constructor(
		app: App,
		placeholder: string,
		private readonly items: { id: string; label: string }[],
		private readonly pick: (item: { id: string; label: string }) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): { id: string; label: string }[] {
		return this.items;
	}
	getItemText(item: { id: string; label: string }): string {
		return item.label;
	}
	onChooseItem(item: { id: string; label: string }): void {
		this.pick(item);
	}
}

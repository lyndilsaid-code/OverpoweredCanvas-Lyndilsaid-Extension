/**
 * The home screen (Lyndilsaid Extension): a start page with two big tiles, Notes and Library, and
 * the notes of the vault as tiles, folder by folder. Folders open, files open in this tab; a long
 * press or a right click gives the menu (open in a new tab, rename, move, delete). New notes,
 * canvases and folders are made in the folder shown.
 */
import { ItemView, Menu, Notice, TFile, TFolder, normalizePath, setIcon, type TAbstractFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { pressable } from "../../ui/press";
import { TextPromptModal } from "../../ui/text-prompt";
import { ConfirmModal, LIBRARY_VIEW, ShelfPicker } from "../reader/library";
import { SIDECAR_SUFFIX } from "../reader/highlights";
import { freePath, isInside, previewOf, safeName, sortEntries, type Entry } from "./items";
import { TILE_MAX, TILE_MIN, type HomeSettings } from "./settings";

export const HOME_VIEW = "opc-home";
const IMAGE = /^(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
const BOOK = /^(pdf|epub)$/i;
const SIZE_STEP = 30;

type Page = "start" | "notes";

interface Item extends Entry {
	file: TAbstractFile;
}

export class HomeView extends ItemView {
	page: Page = "start";
	folder = "";
	private query = "";
	private observer: IntersectionObserver | null = null;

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
		return this.ctx.t(this.page === "notes" ? "home.notes" : "home.title");
	}
	override getIcon(): string {
		return "home";
	}

	override getState(): Record<string, unknown> {
		return { page: this.page, folder: this.folder };
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const s = (state ?? {}) as { page?: unknown; folder?: unknown };
		if (s.page === "start" || s.page === "notes") this.page = s.page;
		if (typeof s.folder === "string") this.folder = s.folder;
		await super.setState(state, result);
		this.render();
	}

	override async onOpen(): Promise<void> {
		this.render();
	}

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
		this.page = page;
		this.folder = folder;
		this.query = "";
		this.render();
		this.app.workspace.requestSaveLayout();
	}

	render(): void {
		const el = this.contentEl;
		el.empty();
		el.addClass("opc-home");
		el.style.setProperty("--opc-home-tile", `${this.ctx.settings.tileSize}px`);
		this.observer?.disconnect();
		(this.leaf as unknown as { updateHeader?(): void }).updateHeader?.();
		if (this.page === "notes") this.renderNotes();
		else this.renderStart();
	}

	// ---------- start page ----------

	private renderStart(): void {
		const t = this.ctx.t;
		const el = this.contentEl.createDiv({ cls: "opc-home-start" });
		el.createEl("h1", { cls: "opc-home-hello", text: this.app.vault.getName() });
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
		choice("files", t("home.notes"), () => this.show("notes"));
		if (activeDocument.body.hasClass("opc-mod-reader")) choice("library", t("reader.library"), () => void this.leaf.setViewState({ type: LIBRARY_VIEW, active: true }));
		const recent = this.app.workspace
			.getLastOpenFiles()
			.map((p) => this.app.vault.getAbstractFileByPath(p))
			.filter((f): f is TFile => f instanceof TFile)
			.slice(0, 8);
		if (!recent.length) return;
		el.createDiv({ cls: "opc-home-section", text: t("home.recent") });
		const grid = el.createDiv({ cls: "opc-home-grid" });
		this.watchPreviews();
		for (const f of recent) this.tile(grid, { name: f.basename, path: f.path, folder: false, mtime: f.stat.mtime, file: f }, true);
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
			const b = crumbs.createEl("button", { cls: `opc-home-crumb${last ? " is-current" : ""}`, text: label });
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
		const smaller = button(actions, "minus", t("home.smaller"), () => this.resize(-SIZE_STEP));
		const bigger = button(actions, "plus", t("home.bigger"), () => this.resize(SIZE_STEP));
		smaller.toggleClass("is-disabled", this.ctx.settings.tileSize <= TILE_MIN);
		bigger.toggleClass("is-disabled", this.ctx.settings.tileSize >= TILE_MAX);
		const grid = this.contentEl.createDiv({ cls: "opc-home-grid" });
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
				for (const c of f.children) {
					if (!this.shown(c)) continue;
					if (c.name.toLocaleLowerCase().includes(q)) found.push(this.entry(c));
					if (c instanceof TFolder) walk(c);
				}
			};
			walk(folder);
		} else for (const c of folder.children) if (this.shown(c)) found.push(this.entry(c));
		const items = sortEntries(found, this.ctx.settings.sort);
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

	private tile(grid: HTMLElement, it: Item, where: boolean): void {
		const t = this.ctx.t;
		const f = it.file;
		const tile = grid.createDiv({ cls: "opc-home-tile" });
		const face = tile.createDiv({ cls: "opc-home-face" });
		if (f instanceof TFolder) {
			tile.addClass("is-folder");
			setIcon(face, "folder");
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
		tile.createDiv({ cls: "opc-home-name", text: it.name });
		const meta = f instanceof TFolder ? t("home.items", { n: f.children.filter((c) => this.shown(c)).length }) : "";
		const place = where && f.parent && !f.parent.isRoot() ? f.parent.path : "";
		if (meta || place) tile.createDiv({ cls: "opc-home-meta", text: [place, meta].filter(Boolean).join(" · ") });
		pressable(
			tile,
			(e) => this.open(f, !!(e && (e.ctrlKey || e.metaKey))),
			(x, y) => this.menu(f, x, y),
		);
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
		menu.addItem((i) => i.setTitle(t("home.open")).setIcon(f instanceof TFolder ? "folder-open" : "file").onClick(() => this.open(f, false)));
		if (f instanceof TFile) menu.addItem((i) => i.setTitle(t("home.openNewTab")).setIcon("file-plus").onClick(() => this.open(f, true)));
		if (f instanceof TFolder) {
			menu.addItem((i) => i.setTitle(t("home.newNote")).setIcon("file-plus").onClick(() => this.create(f, "md")));
			menu.addItem((i) => i.setTitle(t("home.newCanvas")).setIcon("layout-dashboard").onClick(() => this.create(f, "canvas")));
		}
		menu.addSeparator();
		menu.addItem((i) => i.setTitle(t("home.rename")).setIcon("pencil").onClick(() => this.rename(f)));
		menu.addItem((i) => i.setTitle(t("home.move")).setIcon("folder-input").onClick(() => this.moveTo(f)));
		menu.addItem((i) => i.setTitle(t("home.delete")).setIcon("trash-2").onClick(() => this.remove(f)));
		menu.showAtPosition({ x, y });
	}

	private exists = (path: string) => !!this.app.vault.getAbstractFileByPath(normalizePath(path));

	/** A new note or canvas in `folder`: its name is asked first, then it opens in this tab. */
	create(folder: TFolder, ext: "md" | "canvas"): void {
		const t = this.ctx.t;
		const base = t(ext === "md" ? "home.untitled" : "home.untitledCanvas");
		const dir = folder.isRoot() ? "" : folder.path;
		new TextPromptModal(this.app, t, { title: t(ext === "md" ? "home.newNote" : "home.newCanvas"), value: base }, (name) => {
			const clean = safeName(name) || base;
			const path = normalizePath(freePath(this.exists, dir, clean, ext));
			const content = ext === "canvas" ? JSON.stringify({ nodes: [], edges: [] }) : "";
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

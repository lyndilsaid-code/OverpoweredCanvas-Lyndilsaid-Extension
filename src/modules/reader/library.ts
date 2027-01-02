/**
 * The library (Lyndilsaid Extension): one folder of the vault where books (PDF, EPUB) are kept.
 * Its sub-folders are shelves, and theirs are smaller shelves. A tab shows the shelf open, with
 * the books' covers; books are imported from the device, opened in the reader, moved to another
 * shelf, renamed or deleted (with their highlights).
 */
import { FuzzySuggestModal, ItemView, Menu, Modal, Notice, Setting, TFile, TFolder, loadPdfJs, normalizePath, setIcon, type App, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import type { ModuleContext } from "../../core/module";
import { pressable } from "../../ui/press";
import { TextPromptModal } from "../../ui/text-prompt";
import { libraryHost } from "./api";
import { EpubBook } from "./epub-book";
import { isSideFile } from "./book-notes";
import { isStudy, studyName, STUDY_SUFFIX } from "./study";
import type { StudyBooks } from "./study-books";
import type { ReaderSettings } from "./settings";

export const LIBRARY_VIEW = "opc-library";
const BOOK = /^(pdf|epub)$/i;
const HOLD_MS = 550;

/** Covers made this session (data URLs), by path and modification time. */
const covers = new Map<string, string>();

async function makeCover(app: App, file: TFile): Promise<string | null> {
	const key = `${file.path}|${file.stat.mtime}`;
	const known = covers.get(key);
	if (known) return known;
	let url: string | null = null;
	try {
		if (file.extension.toLowerCase() === "epub") {
			const book = await EpubBook.open(await app.vault.readBinary(file));
			const blob = book.coverPath ? await book.url(book.coverPath) : null;
			if (blob) url = await toDataUrl(blob);
			book.close();
		} else {
			const pdfjs = (await loadPdfJs()) as { getDocument(src: { data: Uint8Array }): { promise: Promise<{ getPage(n: number): Promise<{ getViewport(o: { scale: number }): { width: number; height: number }; render(o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }): { promise: Promise<void> } }>; destroy(): Promise<void> }> } };
			const doc = await pdfjs.getDocument({ data: new Uint8Array(await app.vault.readBinary(file)) }).promise;
			const page = await doc.getPage(1);
			const vp1 = page.getViewport({ scale: 1 });
			const vp = page.getViewport({ scale: 240 / vp1.width });
			const canvas = document.createElement("canvas");
			canvas.width = Math.round(vp.width);
			canvas.height = Math.round(vp.height);
			const ctx = canvas.getContext("2d");
			if (ctx) {
				await page.render({ canvasContext: ctx, viewport: vp }).promise;
				url = canvas.toDataURL("image/jpeg", 0.8);
			}
			void doc.destroy();
		}
	} catch {
		url = null;
	}
	if (url) covers.set(key, url);
	return url;
}

/** A picture (blob URL) as a small JPEG data URL, so it outlives the book's blob URLs. */
async function toDataUrl(src: string): Promise<string | null> {
	const img = new Image();
	img.src = src;
	try {
		await img.decode();
	} catch {
		return null;
	}
	const w = 240;
	const h = Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * w);
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	canvas.getContext("2d")?.drawImage(img, 0, 0, w, h);
	return canvas.toDataURL("image/jpeg", 0.8);
}

export class ShelfPicker extends FuzzySuggestModal<TFolder> {
	constructor(
		app: App,
		placeholder: string,
		private readonly shelves: TFolder[],
		private readonly pick: (f: TFolder) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFolder[] {
		return this.shelves;
	}
	getItemText(f: TFolder): string {
		return f.path;
	}
	onChooseItem(f: TFolder): void {
		this.pick(f);
	}
}

export class ConfirmModal extends Modal {
	constructor(
		app: App,
		private readonly text: string,
		private readonly labels: { ok: string; cancel: string },
		private readonly ok: () => void,
	) {
		super(app);
	}
	override onOpen(): void {
		this.contentEl.createEl("p", { text: this.text });
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(this.labels.cancel).onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(this.labels.ok)
					.setWarning()
					.onClick(() => {
						this.close();
						this.ok();
					}),
			);
	}
}

export class LibraryView extends ItemView {
	private folder = "";
	private query = "";
	/** Only the study books, from every shelf. */
	private onlyStudy = false;
	private observer: IntersectionObserver | null = null;

	constructor(
		leaf: WorkspaceLeaf,
		private readonly ctx: ModuleContext<ReaderSettings>,
		private readonly openBook: (file: TFile, leaf: WorkspaceLeaf, newTab: boolean) => void,
		private readonly study: StudyBooks,
	) {
		super(leaf);
		this.navigation = true;
	}

	getViewType(): string {
		return LIBRARY_VIEW;
	}
	getDisplayText(): string {
		return this.ctx.t("reader.library");
	}
	override getIcon(): string {
		return "library";
	}

	override getState(): Record<string, unknown> {
		return { folder: this.folder };
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const folder = (state as { folder?: string } | null)?.folder;
		if (typeof folder === "string") this.folder = folder;
		await super.setState(state, result);
		await this.render();
	}

	private root(): string {
		return normalizePath(this.ctx.settings.folder);
	}

	override async onOpen(): Promise<void> {
		await this.render();
	}

	override async onClose(): Promise<void> {
		this.observer?.disconnect();
	}

	/** The library folder (made when missing) and the shelf shown (inside it). */
	private async ensure(): Promise<TFolder | null> {
		const root = this.root();
		if (!this.app.vault.getAbstractFileByPath(root)) {
			try {
				await this.app.vault.createFolder(root);
			} catch {
				// Made meanwhile.
			}
		}
		if (!this.folder || !(this.folder === root || this.folder.startsWith(`${root}/`))) this.folder = root;
		const f = this.app.vault.getAbstractFileByPath(this.folder);
		if (f instanceof TFolder) return f;
		this.folder = root;
		const r = this.app.vault.getAbstractFileByPath(root);
		return r instanceof TFolder ? r : null;
	}

	/** Shown again when the vault changes under the library. */
	refreshIfUnder(path: string): void {
		const root = this.root();
		if (path === root || path.startsWith(`${root}/`)) void this.render();
	}

	async render(): Promise<void> {
		const folder = await this.ensure();
		const el = this.contentEl;
		el.empty();
		el.addClass("opc-library");
		this.observer?.disconnect();
		if (!folder) return;
		const t = this.ctx.t;
		const head = el.createDiv({ cls: "opc-library-head" });
		const crumbs = head.createDiv({ cls: "opc-library-crumbs" });
		const root = this.root();
		const parts = folder.path.slice(root.length).split("/").filter(Boolean);
		const crumb = (label: string, path: string, last: boolean) => {
			const b = crumbs.createEl("button", { cls: `opc-library-crumb${last ? " is-current" : ""}`, text: label });
			b.addEventListener("click", () => this.go(path));
		};
		crumb(t("reader.library"), root, !parts.length);
		parts.forEach((p, i) => {
			crumbs.createSpan({ cls: "opc-library-sep", text: "›" });
			crumb(p, `${root}/${parts.slice(0, i + 1).join("/")}`, i === parts.length - 1);
		});
		const actions = head.createDiv({ cls: "opc-library-actions" });
		const search = actions.createEl("input", { cls: "opc-library-search", attr: { type: "search", placeholder: t("reader.librarySearch") } });
		search.value = this.query;
		search.addEventListener("input", () => {
			this.query = search.value;
			this.renderShelf(folder, grid);
		});
		const button = (icon: string, label: string, run: () => void) => {
			const b = actions.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
			setIcon(b, icon);
			b.addEventListener("click", run);
		};
		const only = actions.createEl("button", { cls: "opc-study-named opc-library-study" });
		setIcon(only.createSpan(), "notebook-tabs");
		only.createSpan({ text: t("reader.study.list") });
		only.toggleClass("is-active", this.onlyStudy);
		only.addEventListener("click", () => {
			this.onlyStudy = !this.onlyStudy;
			void this.render();
		});
		button("notebook-pen", t("reader.study.new"), () => this.study.createEmpty(folder.path, this.leaf));
		button("folder-plus", t("reader.newShelf"), () => this.newShelf(folder));
		button("import", t("reader.import"), () => this.importBooks(folder));
		const grid = el.createDiv({ cls: "opc-library-grid" });
		this.renderShelf(folder, grid);
	}

	private renderShelf(folder: TFolder, grid: HTMLElement): void {
		grid.empty();
		const t = this.ctx.t;
		const q = this.query.trim().toLocaleLowerCase();
		const isBook = (f: unknown): f is TFile => f instanceof TFile && (isStudy(f.path) || (!this.onlyStudy && BOOK.test(f.extension))) && !isSideFile(f.path);
		const books: TFile[] = [];
		const shelves: TFolder[] = [];
		if (q || this.onlyStudy) {
			const walk = (f: TFolder) => {
				for (const c of f.children) {
					if (c instanceof TFolder) walk(c);
					else if (isBook(c) && c.basename.toLocaleLowerCase().includes(q)) books.push(c);
				}
			};
			walk(folder);
		} else {
			for (const c of folder.children) {
				if (c instanceof TFolder) shelves.push(c);
				else if (isBook(c)) books.push(c);
			}
		}
		const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });
		shelves.sort(byName);
		books.sort(byName);
		if (!shelves.length && !books.length) grid.createDiv({ cls: "opc-library-empty", text: t(this.onlyStudy ? "reader.study.none" : q ? "reader.libraryNoMatch" : "reader.libraryEmpty") });
		const count = (f: TFolder): number => f.children.reduce((n, c) => n + (c instanceof TFolder ? count(c) : isBook(c) ? 1 : 0), 0);
		for (const shelf of shelves) {
			const tile = grid.createDiv({ cls: "opc-library-tile is-shelf" });
			const icon = tile.createDiv({ cls: "opc-library-cover" });
			setIcon(icon, "library-big");
			tile.createDiv({ cls: "opc-library-name", text: shelf.name });
			tile.createDiv({ cls: "opc-library-meta", text: t("reader.books", { n: count(shelf) }) });
			this.press(tile, () => this.go(shelf.path), (x, y) => this.shelfMenu(shelf, x, y));
		}
		this.observer = new IntersectionObserver((entries) => {
			for (const e of entries) {
				if (!e.isIntersecting) continue;
				const el = e.target as HTMLElement;
				this.observer?.unobserve(el);
				const file = this.app.vault.getAbstractFileByPath(el.dataset.path ?? "");
				if (file instanceof TFile && !isStudy(file.path))
					void makeCover(this.app, file).then((url) => {
						if (!url) return;
						el.empty();
						el.createEl("img", { attr: { src: url, alt: "" } });
					});
			}
		}, { root: this.contentEl, rootMargin: "200px" });
		for (const book of books) {
			const tile = grid.createDiv({ cls: "opc-library-tile is-book" });
			const cover = tile.createDiv({ cls: "opc-library-cover", attr: { "data-path": book.path } });
			const own = isStudy(book.path);
			if (own) setIcon(cover, "notebook-tabs");
			cover.toggleClass("is-study", own);
			cover.createDiv({ cls: "opc-library-kind", text: own ? t("reader.study") : book.extension.toUpperCase() });
			tile.createDiv({ cls: "opc-library-name", text: own ? studyName(book.path) : book.basename });
			if (q || this.onlyStudy) tile.createDiv({ cls: "opc-library-meta", text: book.parent?.path ?? "" });
			this.observer.observe(cover);
			this.press(tile, (e) => this.openBook(book, this.leaf, !!(e && (e.ctrlKey || e.metaKey))), (x, y) => this.bookMenu(book, x, y));
		}
	}

	private press(el: HTMLElement, open: (e?: MouseEvent) => void, menu: (x: number, y: number) => void): void {
		pressable(el, open, menu, HOLD_MS);
	}

	go(path: string): void {
		this.folder = path;
		this.query = "";
		void this.render();
		this.app.workspace.requestSaveLayout();
	}

	private shelves(): TFolder[] {
		const out: TFolder[] = [];
		const root = this.app.vault.getAbstractFileByPath(this.root());
		const walk = (f: TFolder) => {
			out.push(f);
			for (const c of f.children) if (c instanceof TFolder) walk(c);
		};
		if (root instanceof TFolder) walk(root);
		return out;
	}

	private newShelf(parent: TFolder): void {
		const t = this.ctx.t;
		new TextPromptModal(this.app, t, { title: t("reader.newShelf"), placeholder: t("reader.shelfName") }, (name) => {
			const path = normalizePath(`${parent.path}/${name.replace(/[\\/:*?"<>|]/g, "-")}`);
			void this.app.vault.createFolder(path).then(
				() => this.render(),
				() => new Notice(t("reader.shelfExists")),
			);
		}).open();
	}

	/** Books picked on the device are copied into the shelf shown. */
	private importBooks(folder: TFolder): void {
		if (libraryHost.pick) return libraryHost.pick(folder.path);
		// On a tablet the picker needs the field in the page (a field outside it never hears back).
		document.body.querySelectorAll(".opc-library-file").forEach((el) => el.remove());
		const input = document.body.createEl("input", { cls: "opc-library-file", attr: { type: "file", multiple: "", accept: ".pdf,.epub,application/pdf,application/epub+zip" } });
		let taken = false;
		const picked = () => {
			const files = Array.from(input.files ?? []);
			if (taken || !files.length) return;
			taken = true;
			input.remove();
			void (async () => {
				let added = 0;
				let skipped = 0;
				for (const f of files) {
					// The kind of book from its name, else from its type (some pickers give no extension).
					const named = /\.(pdf|epub)$/i.exec(f.name)?.[1]?.toLowerCase();
					const typed = f.type === "application/pdf" ? "pdf" : f.type === "application/epub+zip" ? "epub" : undefined;
					const ext = named ?? typed;
					if (!ext) {
						skipped++;
						continue;
					}
					const dot = named ? f.name.lastIndexOf(".") : f.name.length;
					const base = (f.name.slice(0, dot) || "Book").replace(/[\\/:*?"<>|#^[\]]/g, "-");
					let path = normalizePath(`${folder.path}/${base}.${ext}`);
					for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder.path}/${base} ${i}.${ext}`);
					try {
						if (!this.app.vault.getAbstractFileByPath(folder.path)) await this.app.vault.createFolder(folder.path);
						await this.app.vault.createBinary(path, await f.arrayBuffer());
						added++;
					} catch (e) {
						new Notice(this.ctx.t("reader.importFailed", { name: f.name, error: e instanceof Error ? e.message : String(e) }));
					}
				}
				if (added) new Notice(this.ctx.t("reader.imported", { n: added }));
				if (skipped) new Notice(this.ctx.t("reader.importSkipped", { n: skipped }));
				await this.render();
			})();
		};
		input.addEventListener("change", picked);
		input.addEventListener("input", picked);
		input.click();
	}

	private bookMenu(book: TFile, x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(t("reader.open")).setIcon("book-open").onClick(() => this.openBook(book, this.leaf, false)));
		menu.addItem((i) => i.setTitle(t("reader.openNewTab")).setIcon("file-plus").onClick(() => this.openBook(book, this.leaf, true)));
		menu.addItem((i) =>
			i
				.setTitle(t("reader.moveToShelf"))
				.setIcon("folder-input")
				.onClick(() => new ShelfPicker(this.app, t("reader.moveToShelf"), this.shelves(), (f) => void this.move(book, f)).open()),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("reader.rename"))
				.setIcon("pencil")
				.onClick(() =>
					new TextPromptModal(this.app, t, { title: t("reader.rename"), value: isStudy(book.path) ? studyName(book.path) : book.basename }, (name) => {
						const path = normalizePath(`${book.parent?.path ?? ""}/${name.replace(/[\\/:*?"<>|#^[\]]/g, "-")}${isStudy(book.path) ? STUDY_SUFFIX : `.${book.extension}`}`);
						void this.app.fileManager.renameFile(book, path).then(() => this.render());
					}).open(),
				),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("reader.deleteBook"))
				.setIcon("trash-2")
				.onClick(() =>
					new ConfirmModal(this.app, t(isStudy(book.path) ? "reader.study.deleteConfirm" : "reader.deleteBookConfirm", { name: isStudy(book.path) ? studyName(book.path) : book.basename }), { ok: t("reader.deleteBook"), cancel: t("common.cancel") }, () => {
						void this.app.fileManager.trashFile(book).then(() => this.render());
					}).open(),
				),
		);
		menu.showAtPosition({ x, y });
	}

	private shelfMenu(shelf: TFolder, x: number, y: number): void {
		const t = this.ctx.t;
		const menu = new Menu();
		menu.addItem((i) => i.setTitle(t("reader.open")).setIcon("folder-open").onClick(() => this.go(shelf.path)));
		menu.addItem((i) =>
			i
				.setTitle(t("reader.rename"))
				.setIcon("pencil")
				.onClick(() =>
					new TextPromptModal(this.app, t, { title: t("reader.rename"), value: shelf.name }, (name) => {
						const path = normalizePath(`${shelf.parent?.path ?? ""}/${name.replace(/[\\/:*?"<>|]/g, "-")}`);
						void this.app.fileManager.renameFile(shelf, path).then(() => this.render());
					}).open(),
				),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("reader.moveToShelf"))
				.setIcon("folder-input")
				.onClick(() => new ShelfPicker(this.app, t("reader.moveToShelf"), this.shelves().filter((f) => f !== shelf && !f.path.startsWith(`${shelf.path}/`)), (f) => void this.move(shelf, f)).open()),
		);
		menu.addItem((i) =>
			i
				.setTitle(t("reader.deleteShelf"))
				.setIcon("trash-2")
				.onClick(() =>
					new ConfirmModal(this.app, t("reader.deleteShelfConfirm", { name: shelf.name }), { ok: t("reader.deleteShelf"), cancel: t("common.cancel") }, () => {
						void this.app.fileManager.trashFile(shelf).then(() => this.render());
					}).open(),
				),
		);
		menu.showAtPosition({ x, y });
	}

	private async move(item: TFile | TFolder, to: TFolder): Promise<void> {
		const path = normalizePath(`${to.path}/${item.name}`);
		if (this.app.vault.getAbstractFileByPath(path)) return void new Notice(this.ctx.t("reader.shelfExists"));
		await this.app.fileManager.renameFile(item, path);
		await this.render();
	}
}

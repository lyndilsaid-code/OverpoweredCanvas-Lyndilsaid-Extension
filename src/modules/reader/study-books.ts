/** The study books of the vault: made, listed, added to, and written out as Markdown. */
import { Menu, Modal, Notice, Setting, TFile, normalizePath, type App, type WorkspaceLeaf } from "obsidian";
import { logError } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import { TextPromptModal } from "../../ui/text-prompt";
import { libraryHost } from "./api";
import { anchorPage, type Anchor } from "./links";
import type { ReaderSettings } from "./settings";
import { isStudy, joinPages, pageList, readPages, readStudy, renameInStudy, STUDY_SUFFIX, studyMarkdown, studyName, writeStudy, type Piece } from "./study";
import { StudySource } from "./study-source";
import { STUDY_VIEW, type StudyView } from "./study-view";

/** A book this long is read whole without being asked for. */
const WHOLE = 40;

export class StudyBooks {
	readonly views = new Set<StudyView>();
	/** In each, the piece after which the next ones go. */
	private readonly places = new Map<string, string>();
	/** The one added to last. */
	private last = "";

	constructor(private readonly ctx: ModuleContext<ReaderSettings>) {}
	private get app(): App {
		return this.ctx.app;
	}

	placeIn(file: TFile): string | undefined {
		return this.places.get(file.path);
	}
	setPlace(file: TFile, id: string): void {
		this.places.set(file.path, id);
		this.last = file.path;
	}
	pdfs(): TFile[] {
		return this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() === "pdf").sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
	}
	/** A piece's PDF: where it was, else one with the same name (a note made on another device). */
	pdf(path: string): TFile | null {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (f instanceof TFile) return f;
		const name = path.replace(/^.*\//, "");
		return this.pdfs().find((x) => x.name === name) ?? null;
	}
	/** Every study book, the one used last first. */
	all(): TFile[] {
		return this.app.vault.getFiles().filter((f) => isStudy(f.path)).sort((a, b) => Number(b.path === this.last) - Number(a.path === this.last) || b.stat.mtime - a.stat.mtime);
	}

	open(file: TFile, leaf?: WorkspaceLeaf | null, newTab = false): void {
		let to = leaf ?? null;
		if (!newTab) this.app.workspace.iterateAllLeaves((l) => {
			if (l.view.getViewType() === STUDY_VIEW && (l.view as StudyView).file === file) to = l;
		});
		to = newTab || !to ? this.app.workspace.getLeaf("tab") : to;
		void to.setViewState({ type: STUDY_VIEW, state: { file: file.path }, active: true });
		void this.app.workspace.revealLeaf(to);
	}

	async create(name: string, folder: string, pieces: readonly Piece[]): Promise<TFile> {
		const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, "-").trim();
		const path = (n: number) => normalizePath(`${folder && folder !== "/" ? `${folder}/` : ""}${clean}${n > 1 ? ` ${n}` : ""}${STUDY_SUFFIX}`);
		if (folder && folder !== "/" && !this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
		let n = 1;
		while (this.app.vault.getAbstractFileByPath(path(n))) n++;
		const file = await this.app.vault.create(path(n), writeStudy(pieces));
		this.last = file.path;
		return file;
	}
	/** An empty one, its name asked for. */
	createEmpty(folder: string, leaf?: WorkspaceLeaf): void {
		const t = this.ctx.t;
		new TextPromptModal(this.app, t, { title: t("reader.study.new"), help: t("reader.study.newHelp") }, (name) => void this.create(name, folder, []).then((f) => this.open(f, leaf))).open();
	}

	/** Pieces into a study book, open or not. */
	async add(file: TFile, pieces: readonly Piece[]): Promise<void> {
		if (!pieces.length) return void new Notice(this.ctx.t("reader.study.noWords"));
		this.last = file.path;
		const view = [...this.views].find((v) => v.file === file);
		if (view) view.insert(pieces);
		else await this.app.vault.process(file, (text) => {
			const list = readStudy(text);
			const at = list.findIndex((p) => p.id === this.placeIn(file));
			list.splice(at < 0 ? list.length : at + 1, 0, ...pieces);
			return writeStudy(list);
		});
		this.setPlace(file, pieces.at(-1)!.id);
		new Notice(this.ctx.t("reader.study.added", { name: studyName(file.path) }));
	}

	/** The words or the area chosen in a book, into a study book chosen from a menu. */
	addPlace(book: TFile, at: Anchor, e: { x: number; y: number }): void {
		const t = this.ctx.t;
		const read = async (): Promise<Piece[]> => {
			const source = new StudySource(this.app, book);
			try {
				return await source.pieces(anchorPage(at)!, at);
			} finally {
				source.close();
			}
		};
		const failed = (x: unknown) => {
			logError("[overpowered-canvas] study book: add", x);
			new Notice(t("reader.study.noRead"));
		};
		const menu = new Menu();
		for (const f of this.all().slice(0, 12)) menu.addItem((i) => i.setTitle(studyName(f.path)).setIcon("notebook-tabs").onClick(() => void read().then((p) => this.add(f, p)).catch(failed)));
		menu.addItem((i) => i.setTitle(t("reader.study.new")).setIcon("plus").onClick(() => {
			new TextPromptModal(this.app, t, { title: t("reader.study.new"), value: book.basename }, (name) => void read().then((p) => this.create(name, book.parent?.path ?? "", p)).then((f) => new Notice(t("reader.study.added", { name: studyName(f.path) }))).catch(failed)).open();
		}));
		menu.showAtPosition(e);
	}

	/** The reader's button: study books to open, and what can be made of this PDF. */
	menu(book: TFile, page: number, e: MouseEvent | { x: number; y: number }, leaf: WorkspaceLeaf): void {
		const t = this.ctx.t;
		const menu = new Menu();
		if (book.extension.toLowerCase() === "pdf") {
			menu.addItem((i) => i.setTitle(t("reader.study.fromThis")).setIcon("book-copy").onClick(() => this.readDialog(book, page, "study", leaf)));
			menu.addItem((i) => i.setTitle(t("reader.study.toMarkdown")).setIcon("file-output").onClick(() => this.readDialog(book, page, "markdown", leaf)));
		}
		menu.addItem((i) => i.setTitle(t("reader.study.new")).setIcon("plus").onClick(() => this.createEmpty(book.parent?.path ?? this.ctx.settings.folder, leaf)));
		const list = this.all().slice(0, 15);
		if (list.length) menu.addSeparator();
		for (const f of list) menu.addItem((i) => i.setTitle(studyName(f.path)).setIcon("notebook-tabs").onClick(() => this.open(f, leaf)));
		if ("clientX" in e) menu.showAtMouseEvent(e);
		else menu.showAtPosition(e);
	}

	/** Which pages, and under what name; then they are read one by one. */
	readDialog(book: TFile, page: number, what: "study" | "markdown", leaf?: WorkspaceLeaf): void {
		new ReadModal(this.app, this.ctx, book, page, what, (name, pieces) => {
			const made = joinPages(pieces);
			if (!made.length) return void new Notice(this.ctx.t("reader.study.noWords"));
			if (what === "markdown") void this.writeMarkdown(name, book.parent?.path ?? "", made);
			else void this.create(name, book.parent?.path ?? "", made).then((f) => this.open(f, leaf));
		}).open();
	}

	toMarkdown(file: TFile, pieces: readonly Piece[]): Promise<void> {
		return this.writeMarkdown(studyName(file.path), file.parent?.path ?? "", pieces);
	}

	private async writeMarkdown(name: string, folder: string, pieces: readonly Piece[]): Promise<void> {
		const t = this.ctx.t;
		const { vault } = this.app;
		const inApp = libraryHost.share;
		const figures = new Map<string, string>();
		const sources = new Map<string, StudySource>();
		try {
			const pictures = inApp ? [] : pieces.filter((p) => p.book && p.md.startsWith("![["));
			for (const p of pictures) {
				const book = this.pdf(p.book!);
				if (!book) continue;
				let s = sources.get(book.path);
				if (!s) sources.set(book.path, (s = new StudySource(this.app, book)));
				const pic = await s.figure(p.at![0]!, 1000);
				const blob = pic && (await new Promise<Blob | null>((done) => pic.toBlob(done, "image/png")));
				if (!blob) continue;
				const path = await this.app.fileManager.getAvailablePathForAttachment(`${name} ${figures.size + 1}.png`, `${folder}/${name}.md`);
				await vault.createBinary(path, await blob.arrayBuffer());
				figures.set(p.id, `![[${path}]]`);
			}
			const text = studyMarkdown(
				pieces,
				(book, pages) => `*[[${book}#page=${pages[0]}|${book.replace(/^.*\//, "").replace(/\.pdf$/i, "")}, ${t("reader.study.pagesShort", { n: pageList(pages) })}]]*`,
				(p) => figures.get(p.id) ?? p.md,
			);
			if (inApp) return inApp(`${name}.md`, text);
			let path = normalizePath(`${folder && folder !== "/" ? `${folder}/` : ""}${name}.md`);
			for (let i = 2; vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder && folder !== "/" ? `${folder}/` : ""}${name} ${i}.md`);
			const file = await vault.create(path, text);
			await this.app.workspace.getLeaf("tab").openFile(file);
			new Notice(t("reader.study.markdownDone", { name: file.basename }));
		} catch (e) {
			logError("[overpowered-canvas] study book: markdown", e);
			new Notice(t("reader.study.notSaved"), 0);
		} finally {
			for (const s of sources.values()) s.close();
		}
	}

	/** A PDF moved: the pieces taken from it follow. */
	async renamed(from: string, to: string): Promise<void> {
		const quoted = JSON.stringify(from);
		for (const f of this.app.vault.getFiles()) if (isStudy(f.path) && (await this.app.vault.cachedRead(f)).includes(quoted)) await this.app.vault.process(f, (text) => renameInStudy(text, from, to));
	}
}

class ReadModal extends Modal {
	private stopped = false;
	constructor(app: App, private readonly ctx: ModuleContext<ReaderSettings>, private readonly book: TFile, private readonly page: number, private readonly what: "study" | "markdown", private readonly done: (name: string, pieces: Piece[]) => void) {
		super(app);
	}
	override async onOpen(): Promise<void> {
		const t = this.ctx.t;
		const { contentEl: el, book } = this;
		this.setTitle(t(this.what === "study" ? "reader.study.fromThis" : "reader.study.toMarkdown"));
		const source = new StudySource(this.app, book);
		this.close_ = () => source.close();
		const total = await source.pages().catch(() => 0);
		if (!total) return void el.setText(t("reader.study.noRead"));
		let name = this.what === "study" ? t("reader.study.nameOf", { name: book.basename }) : book.basename;
		let pages = total <= WHOLE ? `1-${total}` : `${this.page}-${Math.min(total, this.page + 19)}`;
		el.createEl("p", { cls: "setting-item-description", text: t("reader.study.safe") });
		new Setting(el).setName(t("reader.study.name")).addText((x) => x.setValue(name).onChange((v) => (name = v)));
		new Setting(el).setName(t("reader.study.pages")).setDesc(t("reader.study.pagesHelp", { n: total })).addText((x) => {
			x.setValue(pages).onChange((v) => (pages = v));
			x.inputEl.addClass("opc-study-pages");
		});
		const says = el.createEl("p");
		const row = new Setting(el).addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()));
		row.addButton((b) =>
			b.setButtonText(t("common.apply")).setCta().onClick(() => {
				const list = readPages(pages, total);
				if (!list.length || !name.trim()) return;
				b.setDisabled(true);
				void (async () => {
					const out: Piece[] = [];
					let failed = 0;
					for (const [i, n] of list.entries()) {
						if (this.stopped) return;
						says.setText(t("reader.study.reading", { n: i + 1, all: list.length }));
						try {
							out.push(...(await source.pieces(n)));
						} catch (e) {
							failed++;
							logError(`[overpowered-canvas] study book: page ${n}`, e);
						}
					}
					if (this.stopped) return;
					this.close();
					if (failed) new Notice(t("reader.study.failed", { n: failed }), 0);
					this.done(name.trim(), out);
				})();
			}),
		);
	}
	private close_: () => void = () => {};
	override onClose(): void {
		this.stopped = true;
		this.close_();
		this.contentEl.empty();
	}
}

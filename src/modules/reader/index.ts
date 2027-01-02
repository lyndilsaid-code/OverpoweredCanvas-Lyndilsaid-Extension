/**
 * Reader (Lyndilsaid Extension): a library of books (PDF, EPUB) in a folder of the vault, and a
 * reader for them with highlights in the plugin's colors. Highlights become links to their exact
 * words when dragged into a canvas, the grid, the columns, a note or the drawer (the same links as
 * PDF++ for a PDF), and a tap on a highlight leads back to the notes that link to it.
 */
import { MarkdownView, Setting, TFile, type WorkspaceLeaf } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { logError } from "../../core/log";
import { mainLeaf } from "../../core/panel-leaf";
import type { CanvasViewLike } from "../../internals/types";
import { cardRevealHost } from "../presentation/api";
import { References, SIDECAR_SUFFIX, sidecarPath, type Reference } from "./highlights";
import { LIBRARY_VIEW, LibraryView } from "./library";
import { readerWindowsHost } from "./api";
import { mountWindowsButton } from "./board-button";
import { BookNotes, NOTES_SUFFIX, isSideFile, notesPath } from "./book-notes";
import { engineOf } from "./ocr-read";
import { wordFiles } from "./ocr-store";
import { wordsPath } from "./ocr-words";
import { Books } from "./books";
import { OutsideWindows } from "./outside";
import { splitSubpath } from "./links";
import { isStudy } from "./study";
import { StudyBooks } from "./study-books";
import { STUDY_VIEW, StudyView } from "./study-view";
import { READER_DEFAULTS, sanitizeReader, type ReaderSettings } from "./settings";
import { READER_VIEW, ReaderView } from "./view";

type Ctx = ModuleContext<ReaderSettings>;

interface ViewRegistry {
	getTypeByExtension(ext: string): string | undefined;
	registerExtensions(exts: string[], type: string): void;
	unregisterExtensions(exts: string[]): void;
}

const isBook = (f: unknown): f is TFile => f instanceof TFile && /^(pdf|epub)$/i.test(f.extension);

export const readerModule = defineModule<ReaderSettings>({
	id: "reader",
	name: "reader.name",
	description: "reader.desc",
	group: "extension",
	defaultEnabled: true,
	defaultSettings: READER_DEFAULTS,
	sanitizeSettings: (raw, defaults) => sanitizeReader(raw, defaults),

	enable(ctx: Ctx) {
		const app = ctx.app;
		const refs = new References(app);
		const books = new Books(app);
		const notes = new BookNotes(app);
		const study = new StudyBooks(ctx);
		const registry = (app as unknown as { viewRegistry: ViewRegistry }).viewRegistry;

		const readers = () => app.workspace.getLeavesOfType(READER_VIEW).map((l) => l.view).filter((v): v is ReaderView => v instanceof ReaderView);
		const libraries = () => app.workspace.getLeavesOfType(LIBRARY_VIEW).map((l) => l.view).filter((v): v is LibraryView => v instanceof LibraryView);

		const openBook = (file: TFile, leaf: WorkspaceLeaf | null, newTab: boolean) => {
			if (isStudy(file.path)) return study.open(file, leaf, newTab);
			const target = newTab || !leaf ? app.workspace.getLeaf("tab") : leaf;
			void target.setViewState({ type: READER_VIEW, state: { file: file.path }, active: true });
		};

		const openLibrary = (leaf?: WorkspaceLeaf, folder?: string) => {
			const open = app.workspace.getLeavesOfType(LIBRARY_VIEW)[0];
			const target = leaf ?? open ?? app.workspace.getLeaf("tab");
			const root = ctx.settings.folder;
			const inside = folder && (folder === root || folder.startsWith(`${root}/`)) ? folder : undefined;
			void target.setViewState({ type: LIBRARY_VIEW, state: inside ? { folder: inside } : {}, active: true });
			void app.workspace.revealLeaf(target);
		};

		/** A note or a card linking to a highlight, shown where it is (the grid when it is open). */
		const openReference = (ref: Reference, from: WorkspaceLeaf) => {
			let found: WorkspaceLeaf | null = null;
			app.workspace.iterateAllLeaves((l) => {
				if (!found && l !== from && (l.view as { file?: TFile | null }).file?.path === ref.file.path && l.view.getViewType() !== READER_VIEW) found = l;
			});
			const leaf: WorkspaceLeaf = found ?? app.workspace.getLeaf("split", "vertical");
			void (async () => {
				if (!found) await leaf.openFile(ref.file, { active: true });
				else await app.workspace.revealLeaf(leaf);
				app.workspace.setActiveLeaf(leaf, { focus: true });
				const view = leaf.view;
				if (ref.line !== undefined && view instanceof MarkdownView) {
					const line = ref.line;
					view.setEphemeralState({ line });
					window.setTimeout(() => {
						try {
							view.editor.setCursor({ line, ch: 0 });
							view.editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
						} catch {
							// Reading view: the scroll above is enough.
						}
					}, 150);
					return;
				}
				if (ref.node) {
					const reveal = (tries: number) => {
						const canvas = (leaf.view as Partial<CanvasViewLike>).canvas;
						const node = canvas?.nodes.get(ref.node!);
						if (!canvas || !node) {
							if (tries > 0) window.setTimeout(() => reveal(tries - 1), 150);
							return;
						}
						if (cardRevealHost.reveal?.(canvas, node.id)) return;
						canvas.selectOnly(node);
						const b = node.getBBox();
						const pad = 120;
						canvas.zoomToBbox({ minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad });
					};
					reveal(20);
				}
			})().catch((e) => logError("[overpowered-canvas] reader: open note", e));
		};

		ctx.registerView(READER_VIEW, (leaf) => new ReaderView(leaf, { ctx, refs, books, notes, study, openPlace: (book, sub) => openPlace(book, sub, false), openLibrary: (l, f) => openLibrary(l, f), openReference }));
		ctx.registerView(LIBRARY_VIEW, (leaf) => new LibraryView(leaf, ctx, openBook, study));
		ctx.registerView(STUDY_VIEW, (leaf) => new StudyView(leaf, { ctx, books, study, openPlace: (book, sub) => openPlace(book, sub, false), openLibrary: (l, f) => openLibrary(l, f) }));

		// EPUB files open in the reader (unless another plugin reads them already).
		let ownEpub = false;
		try {
			if (!registry.getTypeByExtension("epub")) {
				registry.registerExtensions(["epub"], READER_VIEW);
				ownEpub = true;
			}
		} catch (e) {
			logError("[overpowered-canvas] reader: epub", e);
		}
		ctx.register(() => {
			if (ownEpub && registry.getTypeByExtension("epub") === READER_VIEW) registry.unregisterExtensions(["epub"]);
		});

		// PDFs open in the reader when the setting says so; otherwise as before (Obsidian, PDF++).
		let pdfBefore: string | null = null;
		const applyPdf = (on: boolean) => {
			try {
				const now = registry.getTypeByExtension("pdf");
				if (on && now !== READER_VIEW) {
					pdfBefore = now ?? "pdf";
					if (now) registry.unregisterExtensions(["pdf"]);
					registry.registerExtensions(["pdf"], READER_VIEW);
				} else if (!on && now === READER_VIEW) {
					registry.unregisterExtensions(["pdf"]);
					registry.registerExtensions(["pdf"], pdfBefore ?? "pdf");
				}
			} catch (e) {
				logError("[overpowered-canvas] reader: pdf", e);
			}
		};
		app.workspace.onLayoutReady(() => applyPdf(ctx.settings.pdfDefault));
		ctx.register(() => applyPdf(false));

		ctx.onSettingsChange((next, prev) => {
			if (next.pdfDefault !== prev.pdfDefault) applyPdf(next.pdfDefault);
			for (const v of readers()) v.settingsChanged(next, prev);
			for (const v of study.views) v.settingsChanged();
			if (next.folder !== prev.folder) for (const l of libraries()) void l.render();
		});

		/**
		 * A link to a place in a book (ours or PDF++'s) opens the reader there: in the book's own tab
		 * when it is open (setting), else in a new tab, so the note stays where it is.
		 */
		const openPlace = (book: TFile, subpath: string, newTab: boolean) => {
			let leaf: WorkspaceLeaf | null = null;
			if (!newTab && ctx.settings.linkTab === "reuse")
				app.workspace.iterateAllLeaves((l) => {
					if (!leaf && l.view instanceof ReaderView && l.view.file?.path === book.path) leaf = l;
				});
			if (leaf) {
				const found: WorkspaceLeaf = leaf;
				void app.workspace.revealLeaf(found);
				app.workspace.setActiveLeaf(found, { focus: true });
				void (found.view as ReaderView).setEphemeralState({ subpath });
				return;
			}
			void app.workspace.getLeaf("tab").setViewState({ type: READER_VIEW, state: { file: book.path, subpath }, active: true });
		};
		/** The book and place a link names, when it is a place in a book the reader should open. */
		const placeOf = (linktext: string, sourcePath: string): { book: TFile; subpath: string } | null => {
			const hash = linktext.indexOf("#");
			if (hash < 0) return null;
			const sub = linktext.slice(hash);
			if (!splitSubpath(sub)) return null;
			const book = app.metadataCache.getFirstLinkpathDest(linktext.slice(0, hash), sourcePath);
			if (!isBook(book)) return null;
			// PDFs: when the setting says so (otherwise PDF++ or Obsidian open them, as before).
			if (book.extension.toLowerCase() === "pdf" && !ctx.settings.linksInReader) return null;
			return { book, subpath: sub };
		};
		ctx.patch("workspace.openLinkText (links to places in books)", app.workspace, {
			openLinkText: (next) =>
				function (this: unknown, linktext: string, sourcePath: string, newLeaf?: unknown, state?: unknown) {
					try {
						const place = placeOf(linktext, sourcePath);
						if (place) {
							openPlace(place.book, place.subpath, newLeaf === true || newLeaf === "tab" || newLeaf === "split" || newLeaf === "window");
							return Promise.resolve();
						}
					} catch (e) {
						logError("[overpowered-canvas] reader: open link", e);
					}
					return next.call(this, linktext, sourcePath, newLeaf as never, state as never);
				},
		});
		// A picture of a book in a note or a card (an area of a PDF, a picture of an EPUB): a small
		// link beside it opens the book there, without editing the note or the card.
		ctx.registerMarkdownPostProcessor((el, info) => {
			for (const embed of Array.from(el.querySelectorAll<HTMLElement>(".internal-embed[src]"))) {
				const src = embed.getAttribute("src") ?? "";
				if (!/(^|&|#)rect=/.test(src) || embed.nextElementSibling?.hasClass("opc-reader-embed-link")) continue;
				const place = placeOf(src, info.sourcePath);
				if (!place) continue;
				const go = createEl("a", { cls: "opc-reader-embed-link", text: ctx.settings.icon, attr: { "aria-label": ctx.t("reader.openInReader"), href: "#" } });
				const stop = (e: Event) => e.stopPropagation();
				go.addEventListener("pointerdown", stop);
				go.addEventListener("mousedown", stop);
				go.addEventListener("click", (e) => {
					e.preventDefault();
					e.stopPropagation();
					openPlace(place.book, place.subpath, false);
				});
				embed.after(go);
			}
		});

		// The saved windows over any other view (30 Dec): a button in every view's bar, the ribbon, a command.
		const outside = new OutsideWindows({ ctx, books, openPlace: (book, sub) => openPlace(book, sub, false), readerInFront: () => mainLeaf(app)?.view instanceof ReaderView });
		const toggleOutside = () => {
			const reader = mainLeaf(app)?.view;
			if (reader instanceof ReaderView) reader.toggleWindowList();
			else outside.toggle();
		};
		Object.assign(readerWindowsHost, { available: true, isOpen: () => outside.isOpen(), toggle: toggleOutside });
		ctx.register(() => {
			Object.assign(readerWindowsHost, { available: false, isOpen: () => false, toggle: () => {} });
			outside.destroy();
		});
		ctx.registerEvent(app.workspace.on("active-leaf-change", () => outside.placeChanged()));
		ctx.onSettingsChange((next, prev) => {
			if (next.windowEdge !== prev.windowEdge || next.windowsMany !== prev.windowsMany || next.windowTree !== prev.windowTree || next.pdfDark !== prev.pdfDark) outside.settingsChanged();
		});
		ctx.onCanvas((canvas) => mountWindowsButton(canvas.wrapperEl, ctx.t("reader.window.outside"), toggleOutside));
		ctx.addRibbonIcon("app-window", ctx.t("reader.window.outside"), toggleOutside);
		ctx.addCommand({ id: "windows", name: ctx.t("reader.window.outside"), icon: "app-window", callback: toggleOutside });
		ctx.addCommand({
			id: "keep-view",
			name: ctx.t("reader.window.keepView"),
			icon: "bookmark-plus",
			checkCallback: (checking) => {
				const view = mainLeaf(app)?.view as { file?: unknown } | undefined;
				// (In the reader a part of the page is drawn round.)
				if (!view?.file || view instanceof ReaderView) return false;
				if (!checking) void outside.keepView();
				return true;
			},
		});

		ctx.addRibbonIcon("library", ctx.t("reader.library"), () => openLibrary());
		ctx.addCommand({ id: "library", name: ctx.t("reader.openLibrary"), icon: "library", callback: () => openLibrary() });
		ctx.addCommand({ id: "study-new", name: ctx.t("reader.study.new"), icon: "notebook-tabs", callback: () => study.createEmpty(ctx.settings.folder) });
		ctx.addCommand({
			id: "study-open",
			name: ctx.t("reader.study.openAs"),
			icon: "notebook-tabs",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!file || !isStudy(file.path) || app.workspace.getActiveViewOfType(StudyView)) return false;
				if (!checking) study.open(file, null, true);
				return true;
			},
		});
		ctx.addCommand({
			id: "remove-unused",
			name: ctx.t("reader.removeUnused"),
			icon: "eraser",
			checkCallback: (checking) => {
				const view = app.workspace.getActiveViewOfType(ReaderView);
				if (!view) return false;
				if (!checking) view.removeUnused();
				return true;
			},
		});
		ctx.addCommand({
			id: "open-in-reader",
			name: ctx.t("reader.openInReader"),
			icon: "book-open",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (!isBook(file) || app.workspace.getActiveViewOfType(ReaderView)) return false;
				if (!checking) openBook(file, app.workspace.getLeaf(false), false);
				return true;
			},
		});
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file) => {
				if (file instanceof TFile && isStudy(file.path)) menu.addItem((i) => i.setTitle(ctx.t("reader.study.openAs")).setIcon("notebook-tabs").onClick(() => study.open(file, null, true)));
				if (!isBook(file)) return;
				if (file.extension.toLowerCase() === "pdf") {
					menu.addItem((i) => i.setTitle(ctx.t("reader.study.fromThis")).setIcon("book-copy").onClick(() => study.readDialog(file, 1, "study")));
					menu.addItem((i) => i.setTitle(ctx.t("reader.study.toMarkdown")).setIcon("file-output").onClick(() => study.readDialog(file, 1, "markdown")));
				}
				menu.addItem((i) => i.setTitle(ctx.t("reader.openInReader")).setIcon("book-open").onClick(() => openBook(file, null, true)));
			}),
		);

		// Highlights follow their book; notes and canvases that change may link to books.
		ctx.registerEvent(
			app.vault.on("rename", (file, oldPath) => {
				if (isBook(file)) {
					const side = app.vault.getAbstractFileByPath(sidecarPath(oldPath));
					if (side instanceof TFile) void app.fileManager.renameFile(side, sidecarPath(file.path)).catch((e) => logError("[overpowered-canvas] reader: move highlights", e));
					const own = app.vault.getAbstractFileByPath(notesPath(oldPath));
					if (own instanceof TFile) void app.fileManager.renameFile(own, notesPath(file.path)).catch((e) => logError("[overpowered-canvas] reader: move notes", e));
					const read = app.vault.getAbstractFileByPath(wordsPath(oldPath));
					if (read instanceof TFile) void app.fileManager.renameFile(read, wordsPath(file.path)).catch((e) => logError("[overpowered-canvas] reader: move words", e));
					wordFiles.renamed(app, oldPath, file.path);
					notes.renamed(oldPath, file.path);
					void study.renamed(oldPath, file.path).catch((e) => logError("[overpowered-canvas] reader: rename in study books", e));
					// Arrows from other books and windows kept in every PDF follow it too.
					void books.renamed(oldPath, file).catch((e) => logError("[overpowered-canvas] reader: rename in other books", e));
					const kept = ctx.settings.windowsKept;
					if (kept.some((w) => w.book === oldPath)) void ctx.updateSettings({ windowsKept: kept.map((w) => (w.book === oldPath ? { ...w, book: file.path } : w)) });
				}
				const views = ctx.settings.windowsKept;
				if (views.some((w) => w.view?.file === oldPath)) {
					void ctx.updateSettings({ windowsKept: views.map((w) => (w.view?.file === oldPath ? { ...w, view: { ...w.view, file: file.path } } : w)) });
					outside.renamed(oldPath, file.path);
				}
				refs.forget(oldPath);
				for (const l of libraries()) {
					l.refreshIfUnder(file.path);
					l.refreshIfUnder(oldPath);
				}
			}),
		);
		ctx.registerEvent(
			app.vault.on("delete", (file) => {
				if (isBook(file)) {
					const side = app.vault.getAbstractFileByPath(sidecarPath(file.path));
					if (side instanceof TFile) void app.fileManager.trashFile(side);
					const own = app.vault.getAbstractFileByPath(notesPath(file.path));
					if (own instanceof TFile) void app.fileManager.trashFile(own);
					const read = app.vault.getAbstractFileByPath(wordsPath(file.path));
					if (read instanceof TFile) void app.fileManager.trashFile(read);
					wordFiles.deleted(app, file.path);
				}
				refs.forget(file.path);
				for (const l of libraries()) l.refreshIfUnder(file.path);
			}),
		);
		ctx.registerEvent(
			app.vault.on("create", (file) => {
				if (file.path.endsWith(NOTES_SUFFIX)) notes.modified(file.path);
				wordFiles.modified(app, file.path);
				if (isSideFile(file.path)) return;
				for (const l of libraries()) l.refreshIfUnder(file.path);
			}),
		);
		ctx.registerEvent(
			app.vault.on("modify", (file) => {
				notes.modified(file.path);
				wordFiles.modified(app, file.path);
				if (!(file instanceof TFile) || (file.extension !== "md" && file.extension !== "canvas")) return;
				refs.forget(file.path);
				for (const v of readers()) v.refsChangedSoon();
			}),
		);
	},

	renderSettings(el, ctx) {
		const t = ctx.t;
		new Setting(el)
			.setName(t("reader.folder.name"))
			.setDesc(t("reader.folder.desc"))
			.addText((x) => x.setValue(ctx.settings.folder).onChange((v) => v.trim() && void ctx.updateSettings({ folder: v.trim() })));
		new Setting(el)
			.setName(t("reader.pdfDefault.name"))
			.setDesc(t("reader.pdfDefault.desc"))
			.addToggle((x) => x.setValue(ctx.settings.pdfDefault).onChange((v) => void ctx.updateSettings({ pdfDefault: v })));
		new Setting(el)
			.setName(t("reader.linksInReader.name"))
			.setDesc(t("reader.linksInReader.desc"))
			.addToggle((x) => x.setValue(ctx.settings.linksInReader).onChange((v) => void ctx.updateSettings({ linksInReader: v })));
		new Setting(el)
			.setName(t("reader.linkTab.name"))
			.setDesc(t("reader.linkTab.desc"))
			.addDropdown((d) =>
				d
					.addOption("reuse", t("reader.linkTab.reuse"))
					.addOption("new", t("reader.linkTab.new"))
					.setValue(ctx.settings.linkTab)
					.onChange((v) => void ctx.updateSettings({ linkTab: v === "new" ? "new" : "reuse" })),
			);
		new Setting(el)
			.setName(t("reader.windowsMany.name"))
			.setDesc(t("reader.windowsMany.desc"))
			.addToggle((x) => x.setValue(ctx.settings.windowsMany).onChange((v) => void ctx.updateSettings({ windowsMany: v })));
		new Setting(el)
			.setName(t("reader.fingers.name"))
			.setDesc(t("reader.fingers.desc"))
			.addDropdown((d) =>
				d
					.addOption("scroll", t("reader.fingers.scroll"))
					.addOption("draw", t("reader.fingers.draw"))
					.setValue(ctx.settings.fingers)
					.onChange((v) => void ctx.updateSettings({ fingers: v === "draw" ? "draw" : "scroll" })),
			);
		new Setting(el)
			.setName(t("reader.underWidthName"))
			.setDesc(t("reader.underWidthDesc"))
			.addSlider((x) => x.setLimits(2, 12, 1).setValue(ctx.settings.underWidth).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ underWidth: v })));
		new Setting(el)
			.setName(t("reader.scrubber"))
			.setDesc(t("reader.scrubberDesc"))
			.addToggle((x) => x.setValue(ctx.settings.scrubber).onChange((v) => void ctx.updateSettings({ scrubber: v })));
		new Setting(el)
			.setName(t("reader.holdMs.name"))
			.setDesc(t("reader.holdMs.desc"))
			.addSlider((x) => x.setLimits(100, 1500, 50).setValue(ctx.settings.holdMs).setDynamicTooltip().onChange((v) => void ctx.updateSettings({ holdMs: v })));
		new Setting(el)
			.setName(t("reader.icon.name"))
			.setDesc(t("reader.icon.desc"))
			.addText((x) => x.setValue(ctx.settings.icon).onChange((v) => v.trim() && !/[[\]|]/.test(v) && void ctx.updateSettings({ icon: v.trim() })));
		new Setting(el)
			.setName(t("reader.position.name"))
			.setDesc(t("reader.position.desc"))
			.addDropdown((d) =>
				d
					.addOption("start", t("reader.position.start"))
					.addOption("end", t("reader.position.end"))
					.setValue(ctx.settings.position)
					.onChange((v) => void ctx.updateSettings({ position: v === "end" ? "end" : "start" })),
			);
		new Setting(el)
			.setName(t("reader.withColor.name"))
			.setDesc(t("reader.withColor.desc"))
			.addToggle((x) => x.setValue(ctx.settings.withColor).onChange((v) => void ctx.updateSettings({ withColor: v })));
		new Setting(el)
			.setName(t("reader.toDrawerSetting.name"))
			.setDesc(t("reader.toDrawerSetting.desc"))
			.addToggle((x) => x.setValue(ctx.settings.toDrawer).onChange((v) => void ctx.updateSettings({ toDrawer: v })));
		const colors = new Setting(el).setName(t("reader.colors.name")).setDesc(t("reader.colors.desc"));
		const draw = () => {
			colors.controlEl.empty();
			const wrap = colors.controlEl.createDiv({ cls: "opc-reader-colors" });
			for (const c of ctx.settings.colors) {
				const b = wrap.createEl("button", { cls: "opc-reader-color", attr: { "aria-label": t("reader.colors.remove") } });
				b.style.setProperty("--opc-color", c);
				b.addEventListener("click", () => {
					if (ctx.settings.colors.length <= 1) return;
					void ctx.updateSettings({ colors: ctx.settings.colors.filter((x) => x !== c) }).then(draw);
				});
			}
			const input = wrap.createEl("input", { attr: { type: "color", "aria-label": t("reader.colors.add") } });
			input.addEventListener("change", () => {
				const v = input.value.toLowerCase();
				if (!ctx.settings.colors.includes(v)) void ctx.updateSettings({ colors: [...ctx.settings.colors, v] }).then(draw);
			});
		};
		draw();
	},
});
